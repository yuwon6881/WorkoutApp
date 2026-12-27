package com.workoutapp.wear.service

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import com.workoutapp.wear.data.RestPolicy
import com.workoutapp.wear.data.WorkoutSnapshot
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Wakes a sleeping watch for a moment, once a minute or sooner, to ask WorkoutApp what changed. Once the
 * workout has been quiet for a while the CPU may sleep, which stops the service's own polling: without
 * this a rest started on the phone would end unannounced. A whole quiet minute costs one short request.
 *
 * Call it on the main thread. Where exact alarms are allowed (`USE_EXACT_ALARM`), the alarm is allowed
 * while idle, so Doze cannot hold it to its next maintenance window; it reaches this check through
 * [Alarm]. Otherwise an alarm with a listener, which needs no permission, ends with the process.
 */
internal class QuietWorkoutCheck(
    context: Context,
    private val handler: Handler,
    private val scope: CoroutineScope,
    /** How long nothing has changed; a workout left open and forgotten is no longer asked about. */
    private val quietMs: () -> Long,
    /** How long to sleep between looks: short enough to find any rest the workout can start before it ends. */
    private val intervalMs: () -> Long = { INTERVAL_MS },
    private val ask: suspend () -> Unit
) {
    private val alarms = context.getSystemService(AlarmManager::class.java)
    private val wakeLock = context.getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "WorkoutWear:check").apply { setReferenceCounted(false) }
    private var armed = false
    private var stopped = false
    private var askedAtMs: Long? = null
    private val onAlarm = AlarmManager.OnAlarmListener { check() }
    private val whileIdle = PendingIntent.getBroadcast(context, 0, Intent(context, Alarm::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    /** The watch stays up for [awakeMs] anyway; the first check comes a while after that. */
    fun scheduleAfter(awakeMs: Long) {
        cancel()
        if (stopped) return
        armed = true
        val at = SystemClock.elapsedRealtime() + awakeMs + intervalMs()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
            armedCheck = this
            alarms.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, whileIdle)
        } else {
            alarms.setExact(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, TAG, onAlarm, handler)
        }
    }

    /** Takes a forgotten workout up again; one still being looked in on keeps its own time. */
    fun resume() {
        if (!armed) scheduleAfter(0L)
    }

    /** The screen came on over a workout nobody looks in on any more: one finished elsewhere leaves the watch face. */
    fun glance() {
        val asked = askedAtMs
        if (armed || stopped || (asked != null && SystemClock.elapsedRealtime() - asked < GLANCE_EVERY_MS)) return
        check()
    }

    fun cancel() {
        armed = false
        alarms.cancel(onAlarm)
        alarms.cancel(whileIdle)
        if (armedCheck === this) armedCheck = null
    }

    fun stop() {
        if (!stopped) cancel()
        stopped = true
        if (wakeLock.isHeld) wakeLock.release()
    }

    /**
     * Ends this check with an alarm that starts the service afresh. Android has just refused the foreground to
     * a service it restarted itself, but lets one started by an exact alarm have it.
     */
    fun stopAndReturn() {
        stop()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
            alarms.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + RETURN_MS, whileIdle)
        }
    }

    private fun check() {
        armed = false
        if (stopped) return
        askedAtMs = SystemClock.elapsedRealtime()
        wakeLock.acquire(AWAKE_MS)
        scope.launch {
            try {
                withTimeoutOrNull(ASK_MS) { ask() }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                Log.d(TAG, "Check skipped: ${failure.message}")
            }
            // Posted behind any change just taken in, which holds the CPU for itself and sets the next check.
            handler.post {
                if (wakeLock.isHeld) wakeLock.release()
                if (!armed && quietMs() < FORGOTTEN_AFTER_MS) scheduleAfter(0L)
            }
        }
    }

    /**
     * Hands an idle-allowed alarm to the check that set it, holding the CPU until the check holds it. With
     * no check left, Android ended the process meanwhile: the workout's service is started again.
     */
    class Alarm : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val check = armedCheck ?: return WorkoutReturn.restore(context)
            val pending: PendingResult? = goAsync()
            check.handler.post {
                try {
                    if (armedCheck === check && check.armed) check.check()
                } finally {
                    pending?.finish()
                }
            }
        }
    }

    internal companion object {
        private const val TAG = "WorkoutQuietCheck"
        /** The check whose idle-allowed alarm is set; there is one service, so one at a time. */
        @Volatile private var armedCheck: QuietWorkoutCheck? = null
        const val INTERVAL_MS = 60_000L
        const val FORGOTTEN_AFTER_MS = 60 * 60_000L
        const val GLANCE_EVERY_MS = 5 * 60_000L
        private const val RETURN_MS = 1_000L
        private const val ASK_MS = 15_000L
        private const val AWAKE_MS = 20_000L
        /** Waking more often than this costs more than a rest so short is worth. */
        private const val SHORTEST_INTERVAL_MS = 20_000L
        /** What is left of a rest found as late as it can be, for the question to be answered in. */
        private const val FOUND_WITH_MS = 10_000L

        /** A rest that starts just after one look has to be found by the next, so the shortest one sets the pace. */
        fun intervalFor(snapshot: WorkoutSnapshot?): Long {
            if (snapshot == null || snapshot.session.pausedAt != null) return INTERVAL_MS
            val shortest = RestPolicy.shortestRestSeconds(snapshot.session, snapshot.defaultRestSeconds) ?: return INTERVAL_MS
            return (shortest * 1_000L - FOUND_WITH_MS).coerceIn(SHORTEST_INTERVAL_MS, INTERVAL_MS)
        }
    }
}
