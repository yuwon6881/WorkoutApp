package com.workoutapp.wear.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import com.workoutapp.wear.MainActivity
import com.workoutapp.wear.R
import com.workoutapp.wear.data.WorkoutRepository
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.data.WorkoutStore
import com.workoutapp.wear.ui.elapsedWorkoutSeconds
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Keeps the live workout one tap away from the watch face and buzzes when rest ends. It exists only
 * while a workout is active or its finish is waiting to sync.
 */
class WorkoutOngoingService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var store: WorkoutStore
    private val pollScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var pollJob: Job? = null
    private var restAlert: Runnable? = null
    private var timerAlert: Runnable? = null
    @Volatile private var restWakeLock: PowerManager.WakeLock? = null
    private lateinit var quietCheck: QuietWorkoutCheck
    private val screenOn = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = quietCheck.glance()
    }
    private var sessionName = "Workout"
    private var lastNotificationKey: String? = null
    /** Until when the chip says the rest is over, on the wall clock. */
    private var restCompleteUntilMs = 0L
    /** When this service last took in a changed workout, on the clock that keeps running through sleep. */
    @Volatile private var changedAtMs = 0L
    /** When the app was last opened on it; a workout somebody looks at is not a forgotten one. */
    @Volatile private var seenAtMs = 0L
    /** Ends a long wait between polls as soon as the workout changes, so a new rest gets its last check. */
    private val changed = Channel<Unit>(Channel.CONFLATED)

    override fun onCreate() {
        super.onCreate()
        store = WorkoutStore.get(applicationContext)
        createNotificationChannel()
        quietCheck = QuietWorkoutCheck(
            this, handler, pollScope,
            quietMs = { SystemClock.elapsedRealtime() - maxOf(changedAtMs, seenAtMs) },
            intervalMs = { QuietWorkoutCheck.intervalFor(store.readSnapshot()) }
        ) {
            val repository = WorkoutRepository.get(applicationContext)
            // Answered while the watch was up anyway, by the screen or by the polling here.
            if (!repository.readWithin(PhoneCheckTiming.HELD_POLL_MS + SCREEN_READ_MS)) repository.refresh()
        }
        ContextCompat.registerReceiver(this, screenOn, IntentFilter(Intent.ACTION_SCREEN_ON), ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val snapshot = store.readSnapshot()
        sessionName = intent?.getStringExtra(ServiceStarts.EXTRA_SESSION_NAME) ?: snapshot?.session?.name ?: "Workout"
        // Foreground first: a start through startForegroundService must reach it even when it is about to stop.
        lastNotificationKey = notificationKey(snapshot)
        val shown = startInForeground(buildNotification(snapshot))
        if (intent != null) ServiceStarts.arrived()
        if (!shown) {
            // Without an intent Android restarted it by itself. Refused again on its return, it waits for the app.
            if (intent == null) quietCheck.stopAndReturn()
            stopSelf(startId)
            return START_NOT_STICKY
        }
        if (snapshot == null || (!snapshot.session.active && !snapshot.pendingFinish)) {
            // The workout ended while this start was on its way, or before a sticky restart; nothing is left to
            // track. Only this start is ended: another may already be waiting for the foreground.
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf(startId)
            return START_NOT_STICKY
        }
        running = this
        rearmForChange(snapshot)
        startPhoneChangePolling()
        return START_STICKY
    }

    /**
     * Takes in a changed snapshot without another foreground start, which Android 12+ refuses while the
     * app is off screen: that is exactly when a rest started or skipped on the phone must reach the buzz.
     */
    private fun onSnapshotChanged(name: String) {
        val snapshot = store.readSnapshot()
        if (snapshot == null || (!snapshot.session.active && !snapshot.pendingFinish)) {
            running = null
            stopForeground(STOP_FOREGROUND_REMOVE)
            ServiceStarts.stop(this)
            return
        }
        sessionName = name
        val key = notificationKey(snapshot)
        if (key != lastNotificationKey) showWorkout()
        rearmForChange(snapshot)
        startPhoneChangePolling()
    }

    private fun notificationKey(snapshot: WorkoutSnapshot?): String =
        "$sessionName|${snapshot?.session?.active}|${snapshot?.session?.pausedAt}|${snapshot?.session?.startedAt}|${snapshot?.session?.pausedSeconds}|${snapshot?.pendingFinish}|${snapshot?.restEndsAtEpochMs}"

    private fun rearmForChange(snapshot: WorkoutSnapshot) {
        changedAtMs = SystemClock.elapsedRealtime()
        scheduleAlerts(snapshot)
        // Signalled after the alerts hold the CPU, so the poll loop wakes to a held wake lock.
        changed.trySend(Unit)
    }

    /**
     * The phone's changes only reach the watch through the API, and the screen's own refresh stops once
     * the app is off screen. While a workout is open this waits on WorkoutApp for each next change, so a rest started on the
     * phone buzzes here and one it skipped does not; an adopted change re-arms the alerts through
     * `startRest`/`start`. The loop is driven by the clock, never by an alert callback, so it cannot
     * feed back into itself.
     */
    private fun startPhoneChangePolling() {
        if (pollJob?.isActive == true) return
        pollJob = pollScope.launch {
            var failures = 0
            while (isActive) {
                val snapshot = store.readSnapshot()
                if (snapshot == null || (!snapshot.session.active && !snapshot.pendingFinish)) return@launch
                // A finish waiting to sync is background work's job; nothing on the phone can change it.
                val wait = PhoneCheckTiming.refreshDelayMs(
                    snapshot, System.currentTimeMillis(), SystemClock.elapsedRealtime() - changedAtMs, failures
                ) ?: return@launch
                if (restWakeLock?.isHeld != true) {
                    // Nothing holds the CPU (no alert ahead, nothing changed lately): a request sent now would
                    // freeze as soon as the watch sleeps. The quiet check looks in on its own alarm; this waits
                    // for the next change, which re-arms the wake lock.
                    changed.receive()
                    failures = 0
                    continue
                }
                try {
                    val repository = WorkoutRepository.get(applicationContext)
                    // The screen does its own waiting while it is on, and a steady poll is all a quiet,
                    // paused or unreachable workout needs.
                    val held = wait <= PhoneCheckTiming.HELD_POLL_MS && failures == 0 && !repository.isAwaitingChange && repository.isPaired()
                    val moved = if (held) changeElsewhere(repository, wait)
                        // A change only re-times the next poll; it never causes one.
                        else if (withTimeoutOrNull(wait) { changed.receive() } != null) null else true
                    if (moved == null) continue
                    if (moved && !repository.isAwaitingChange &&
                        (held || (restWakeLock?.isHeld == true && !repository.readWithin(SCREEN_READ_MS)))) {
                        repository.refresh()
                    }
                    failures = 0
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    failures++
                    // Offline or signed out: the stored snapshot stays authoritative until the next pass.
                    Log.d(TAG, "Background refresh skipped: ${failure.message}")
                }
            }
        }
    }

    /**
     * Has WorkoutApp hold the question for [wait]: true as soon as another device changes the workout,
     * false if none does, null when this watch changed it and the wait must be timed afresh.
     */
    private suspend fun changeElsewhere(repository: WorkoutRepository, wait: Long): Boolean? = coroutineScope {
        val asking = async { repository.awaitChange(wait) }
        select<Boolean?> {
            changed.onReceive { null }
            asking.onAwait { it }
        }.also { asking.cancel() }
    }

    override fun onDestroy() {
        if (running === this) running = null
        unregisterReceiver(screenOn)
        pollJob?.cancel()
        restAlert?.let(handler::removeCallbacks)
        timerAlert?.let(handler::removeCallbacks)
        handler.removeCallbacks(endRestComplete)
        releaseRestWakeLock()
        quietCheck.stop()
        pollScope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    /** False when Android refuses, as it may when it restarts the service itself while the app is off screen. */
    private fun startInForeground(notification: Notification): Boolean = try {
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        true
    } catch (refused: IllegalStateException) {
        Log.w(TAG, "Deferred the workout notification until the app is opened.", refused)
        false
    }

    private fun buildNotification(snapshot: WorkoutSnapshot?, statusOverride: String? = null): Notification {
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            // Wear resumes the existing task from the watch-face chip; clearing the task would restart it.
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val paused = snapshot?.session?.pausedAt != null
        val nowWall = System.currentTimeMillis()
        val restEndsAt = snapshot?.restEndsAtEpochMs?.takeIf { statusOverride == null && !paused && it > nowWall }
        val content = statusOverride ?: when {
            snapshot?.pendingFinish == true -> "Finish saved on watch • Sync pending"
            paused -> "Workout paused • Tap to return"
            restEndsAt != null -> "Rest timer running • Tap to return"
            else -> "Workout active • Tap to return"
        }
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_workout_status)
            .setColor(ContextCompat.getColor(this, R.color.brand_accent))
            .setContentTitle(sessionName)
            .setContentText(content)
            .setContentIntent(pendingIntent)
            .setCategory(NotificationCompat.CATEGORY_WORKOUT)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
        runCatching {
            OngoingActivity.Builder(this, NOTIFICATION_ID, builder)
                .setStaticIcon(R.drawable.ic_workout_status)
                .setTouchIntent(pendingIntent)
                .setTitle(sessionName)
                .setCategory(NotificationCompat.CATEGORY_WORKOUT)
                .setContentDescription(content)
                .setStatus(ongoingStatus(snapshot, restEndsAt, statusOverride ?: content))
                .build()
                .apply(this)
        }
        return builder.build()
    }

    /**
     * Live parts for the watch-face chip: a rest countdown while resting, otherwise the active training
     * clock. Both run on the elapsed-realtime clock, so the chip ticks without waking this service.
     */
    private fun ongoingStatus(snapshot: WorkoutSnapshot?, restEndsAt: Long?, fallback: String): Status {
        val nowWall = System.currentTimeMillis()
        val nowRealtime = SystemClock.elapsedRealtime()
        if (restEndsAt != null) {
            val restZero = nowRealtime + (restEndsAt - nowWall).coerceAtLeast(0)
            return Status.Builder()
                .addTemplate("Rest #rest#")
                .addPart("rest", Status.TimerPart(restZero))
                .build()
        }
        val session = snapshot?.session
        if (session != null && session.active && session.pausedAt == null && !snapshot.pendingFinish) {
            val elapsedSeconds = elapsedWorkoutSeconds(session, nowWall)
            if (elapsedSeconds != null) {
                return Status.Builder()
                    .addTemplate("#elapsed#")
                    .addPart("elapsed", Status.StopwatchPart(nowRealtime - elapsedSeconds * 1_000))
                    .build()
            }
        }
        return Status.forPart(Status.TextPart(fallback))
    }

    private fun createNotificationChannel() {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Workout session", NotificationManager.IMPORTANCE_LOW).apply {
            description = "One-tap return to the active workout and rest timer"
            setSound(null, null)
            enableVibration(false)
        })
    }

    /** Arms the end-of-rest and end-of-countdown pulses; either may be absent. */
    private fun scheduleAlerts(snapshot: WorkoutSnapshot) {
        restAlert?.let(handler::removeCallbacks)
        restAlert = null
        timerAlert?.let(handler::removeCallbacks)
        timerAlert = null
        val restDeadline = scheduleRestAlert(snapshot)
        val timerDeadline = scheduleTimerAlert(snapshot)
        // With the screen off the CPU sleeps and a posted callback would stall until the next wake,
        // so a partial wake lock bounded to the last pending alert keeps each buzz on time.
        stayAwake(snapshot, listOfNotNull(restDeadline, timerDeadline).maxOrNull())
    }

    /**
     * Holds the CPU through the last pending alert, and for a few minutes after the workout last
     * changed, so a set logged on the phone between rests still reaches a watch whose screen is off.
     * A workout left open and untouched lets the watch sleep; [QuietWorkoutCheck] then looks in briefly.
     */
    private fun stayAwake(snapshot: WorkoutSnapshot?, lastAlertAt: Long?) {
        val following = snapshot != null && snapshot.session.active && snapshot.session.pausedAt == null && !snapshot.pendingFinish
        val nowMs = System.currentTimeMillis()
        // A watch asleep before "Rest complete" is taken down would go on saying it until the next wake.
        val lastDueAt = listOfNotNull(lastAlertAt, restCompleteUntilMs.takeIf { it > nowMs }).maxOrNull()
        val awakeMs = PhoneCheckTiming.wakeDurationMs(
            sinceChangeMs = (SystemClock.elapsedRealtime() - changedAtMs).takeIf { following },
            untilAlertMs = lastDueAt?.let { it - nowMs }
        )
        holdRestWakeLock(awakeMs)
        if (snapshot != null && snapshot.session.active && !snapshot.pendingFinish) quietCheck.scheduleAfter(awakeMs) else quietCheck.cancel()
    }

    /**
     * A timed set counting down to its target pulses when it ends even with the screen off, when the
     * page's own countdown cannot run. The store claim keeps the page and this service to one pulse.
     */
    private fun scheduleTimerAlert(snapshot: WorkoutSnapshot): Long? {
        if (snapshot.session.pausedAt != null || !snapshot.session.active || snapshot.pendingFinish) return null
        val doneSetIds = snapshot.session.exercises.asSequence()
            .flatMap { it.sets.asSequence() }
            .filter { it.done }
            .map { it.id }
            .toSet()
        val (setId, timer) = snapshot.setTimers.orEmpty().entries
            .filter { (id, _) -> id !in doneSetIds }
            .mapNotNull { (id, timer) -> timer.countdownEndsAt()?.let { id to timer } }
            .minByOrNull { (_, timer) -> timer.countdownEndsAt()!! } ?: return null
        val deadline = timer.countdownEndsAt() ?: return null
        val startedAt = timer.startedAt ?: return null
        val alert = object : Runnable {
            override fun run() {
                val remaining = deadline - System.currentTimeMillis()
                if (remaining > 0) {
                    handler.postDelayed(this, remaining)
                    return
                }
                if (store.claimSetTimerAlert(setId, startedAt) && alertStillMatters(deadline)) vibrateAlert(this@WorkoutOngoingService)
                timerAlert = null
                // Only the earliest countdown is armed at a time; arm the next running one now,
                // or a second timed set would stay silent until something else updated the service.
                val latest = store.readSnapshot()
                if (latest != null && (latest.session.active || latest.pendingFinish)) scheduleAlerts(latest)
                else if (restAlert == null) releaseRestWakeLock()
            }
        }
        timerAlert = alert
        handler.postDelayed(alert, (deadline - System.currentTimeMillis()).coerceAtLeast(0L))
        return deadline
    }

    private fun scheduleRestAlert(snapshot: WorkoutSnapshot): Long? {
        val deadline = snapshot.restEndsAtEpochMs
        val generation = snapshot.restGeneration
        if (deadline == null || generation == null || !snapshot.session.active || snapshot.pendingFinish || snapshot.session.pausedAt != null) return null
        val alert = object : Runnable {
            override fun run() {
                val remaining = deadline - System.currentTimeMillis()
                if (remaining > 0) {
                    handler.postDelayed(this, remaining)
                    return
                }
                val timely = alertStillMatters(deadline)
                if (store.claimRestAlert(generation) && timely) vibrateAlert(this@WorkoutOngoingService)
                restAlert = null
                // A rest replaced meanwhile is not over; its own alert is armed by the change that replaced it.
                if (store.readSnapshot()?.alertedRestGeneration == generation) if (timely) showRestComplete() else showWorkout()
                if (timerAlert == null) stayAwake(store.readSnapshot(), null)
            }
        }
        restAlert = alert
        handler.postDelayed(alert, (deadline - System.currentTimeMillis()).coerceAtLeast(0L))
        return deadline
    }

    /** Says the rest is over for a moment, then the chip counts the workout again. Any change sooner does the same. */
    private fun showRestComplete() {
        lastNotificationKey = REST_COMPLETE
        restCompleteUntilMs = System.currentTimeMillis() + REST_COMPLETE_MS
        post(buildNotification(store.readSnapshot(), "Rest complete • Tap to return"))
        handler.removeCallbacks(endRestComplete)
        handler.postDelayed(endRestComplete, REST_COMPLETE_MS)
    }

    private val endRestComplete = Runnable {
        if (lastNotificationKey == REST_COMPLETE) showWorkout()
    }

    private fun showWorkout() {
        val snapshot = store.readSnapshot() ?: return
        restCompleteUntilMs = 0L
        lastNotificationKey = notificationKey(snapshot)
        post(buildNotification(snapshot))
    }

    private fun post(notification: Notification) {
        runCatching { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification) }
    }

    private fun holdRestWakeLock(timeoutMs: Long) {
        releaseRestWakeLock()
        if (timeoutMs <= 0) return
        restWakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "WorkoutWear:rest")
            .apply {
                setReferenceCounted(false)
                acquire(timeoutMs.coerceAtMost(MAX_REST_WAKE_LOCK_MS))
            }
    }

    private fun releaseRestWakeLock() {
        restWakeLock?.takeIf { it.isHeld }?.release()
        restWakeLock = null
    }

    companion object {
        private const val TAG = "WorkoutOngoingService"
        private const val CHANNEL_ID = "workout-session"
        private const val NOTIFICATION_ID = 7191
        private const val ACTION_START = "com.workoutapp.wear.START"
        private const val ACTION_REST = "com.workoutapp.wear.REST"
        private const val ACTION_UPDATE = "com.workoutapp.wear.UPDATE"
        /** Stands in for the notification key while "Rest complete" shows, so the next change always redraws it. */
        private const val REST_COMPLETE = "rest-complete"
        private const val REST_COMPLETE_MS = 15_000L
        private const val SCREEN_READ_MS = 3_000L
        // A timed set lasts up to two hours (WorkoutRepository.MAX_SET_SECONDS); a lock capped below
        // that lets the CPU sleep through the end of a long countdown with the screen off.
        private const val MAX_REST_WAKE_LOCK_MS = WorkoutRepository.MAX_SET_SECONDS * 1_000L + 5 * 60_000L

        /** The one live instance, set once it is in the foreground. */
        @Volatile private var running: WorkoutOngoingService? = null

        internal val isRunning: Boolean get() = running != null

        fun start(context: Context, sessionName: String) = send(context, ACTION_START, sessionName)

        fun startRest(context: Context, sessionName: String) {
            // The service reads the persisted deadline and generation from SQLite on every start.
            send(context, ACTION_REST, sessionName)
        }

        fun update(context: Context, sessionName: String) = send(context, ACTION_UPDATE, sessionName)

        /**
         * Shows the notification afresh, also when nothing about the workout moved: Android drops one posted
         * before notifications were allowed. Only while the app is on screen, as it is a foreground start.
         */
        fun showAgain(context: Context, sessionName: String) = ServiceStarts.request(context, ACTION_START, sessionName)

        /** The screen no longer waits on WorkoutApp, so the wait passes to the service now and not at its next turn. */
        fun screenLeft() { running?.changed?.trySend(Unit) }

        /** See [WorkoutRepository.screenSeen]. Without a running service there is nothing to do: opening the app starts it. */
        fun screenSeen() {
            val live = running ?: return
            live.seenAtMs = SystemClock.elapsedRealtime()
            live.handler.post {
                val followed = live.store.readSnapshot()?.let { it.session.active && !it.pendingFinish } == true
                if (running === live && followed) live.quietCheck.resume()
            }
        }

        fun stop(context: Context) = ServiceStarts.stop(context)

        private fun send(context: Context, action: String, sessionName: String) {
            val live = running
            if (live == null) ServiceStarts.request(context, action, sessionName)
            else live.handler.post {
                if (running === live) live.onSnapshotChanged(sessionName)
                else ServiceStarts.request(context, action, sessionName)
            }
        }
    }
}
