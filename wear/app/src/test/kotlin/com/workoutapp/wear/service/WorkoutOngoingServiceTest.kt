package com.workoutapp.wear.service

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibratorManager
import com.workoutapp.wear.data.SetTimerSnapshot
import com.workoutapp.wear.data.WorkoutExercise
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.data.WorkoutSet
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.data.WorkoutStore
import java.time.Duration
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows
import org.robolectric.android.controller.ServiceController
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import org.robolectric.shadows.ShadowAlarmManager
import org.robolectric.shadows.ShadowPowerManager
import org.robolectric.shadows.ShadowVibrator

@RunWith(org.robolectric.RobolectricTestRunner::class)
@Config(sdk = [36])
@LooperMode(LooperMode.Mode.PAUSED)
class WorkoutOngoingServiceTest {
    private lateinit var context: Context
    private lateinit var store: WorkoutStore
    private val controllers = mutableListOf<ServiceController<WorkoutOngoingService>>()

    @Before
    fun setUp() {
        context = RuntimeEnvironment.getApplication()
        store = WorkoutStore.get(context)
        store.clearAll()
        ShadowPowerManager.clearWakeLocks()
        ShadowVibrator.reset()
    }

    @After
    fun tearDown() {
        controllers.asReversed().forEach { runCatching { it.destroy() } }
        controllers.clear()
        store.clearAll()
        ShadowPowerManager.clearWakeLocks()
        ShadowVibrator.reset()
    }

    @Test
    fun `replacement cancellation pause finish and destruction release the real service wake lock`() {
        val first = snapshot(restEndsAt = now() + 60_000, generation = "rest-1")
        store.saveSnapshot(first)
        val controller = newService()
        dispatch(controller, 1)
        val firstLock = latestWakeLock()
        assertTrue(firstLock.isHeld)

        store.saveSnapshot(first.copy(restEndsAtEpochMs = now() + 90_000, restGeneration = "rest-2"))
        dispatch(controller, 2)
        val replacementLock = latestWakeLock()
        assertFalse(firstLock.isHeld)
        assertTrue(replacementLock.isHeld)

        store.saveSnapshot(first.copy(restEndsAtEpochMs = null, restGeneration = null))
        dispatch(controller, 3)
        assertFalse(replacementLock.isHeld)

        store.saveSnapshot(first.copy(
            restEndsAtEpochMs = now() + 60_000,
            restGeneration = "rest-paused",
            session = first.session.copy(pausedAt = "2026-09-27T10:00:00Z")
        ))
        dispatch(controller, 4)
        assertFalse(latestWakeLock().isHeld)

        store.saveSnapshot(first.copy(restEndsAtEpochMs = now() + 60_000, restGeneration = "rest-resumed"))
        dispatch(controller, 5)
        val resumedLock = latestWakeLock()
        assertTrue(resumedLock.isHeld)
        controller.destroy()
        controllers.remove(controller)
        assertFalse(resumedLock.isHeld)

        val finished = newService()
        store.saveSnapshot(first.copy(
            session = first.session.copy(active = false, finishedAt = "2026-09-27T10:01:00Z"),
            restEndsAtEpochMs = null,
            restGeneration = null
        ))
        dispatch(finished, 6)
        assertFalse(latestWakeLock().isHeld)
    }

    @Test
    fun `stale generations are ignored and the persisted service alert vibrates once`() {
        val staleDeadline = now() + 100
        store.saveSnapshot(snapshot(restEndsAt = staleDeadline, generation = "stale"))
        val controller = newService()
        dispatch(controller, 1)
        val staleAlert = restAlert(controller)

        // Run the actual pending callback after SQLite has advanced to a different generation.
        store.saveSnapshot(snapshot(restEndsAt = now() + 10_000, generation = "current"))
        Thread.sleep(150)
        val vibrator = Shadows.shadowOf(context.getSystemService(VibratorManager::class.java).defaultVibrator)
        vibrator.setHasVibrator(true)
        staleAlert.run()
        assertFalse(vibrator.isVibrating)
        assertEquals("current", store.readSnapshot()?.restGeneration)
        assertNull(store.readSnapshot()?.alertedRestGeneration)

        store.saveSnapshot(snapshot(restEndsAt = now() + 100, generation = "current"))
        dispatch(controller, 2)
        val currentAlert = restAlert(controller)
        Thread.sleep(150)
        currentAlert.run()
        idle()
        assertTrue(vibrator.isVibrating)
        assertArrayEquals(longArrayOf(0, 300, 150, 300), vibrator.pattern)
        // Unmarked vibrations from an app off screen are dropped, and notification ones follow silent mode, so it is an alarm.
        assertEquals(VibrationAttributes.USAGE_ALARM, (vibrator.vibrationAttributesFromLastVibration as VibrationAttributes).usage)
        assertEquals("current", store.readSnapshot()?.alertedRestGeneration)
        assertNull(store.readSnapshot()?.restGeneration)

        ShadowVibrator.reset()
        currentAlert.run()
        idle()
        assertFalse(vibrator.isVibrating)

        dispatch(controller, 3)
        idle()
        assertFalse(Shadows.shadowOf(context.getSystemService(VibratorManager::class.java).defaultVibrator).isVibrating)
    }

    @Test
    fun `a timed countdown pulses once from the service with the screen off and keeps the target`() {
        val startedAt = now()
        val running = SetTimerSnapshot(startedAt = startedAt, targetSeconds = 1)
        store.saveSnapshot(snapshot(restEndsAt = null, generation = null).copy(setTimers = mapOf("plank-1" to running)))
        val controller = newService()
        dispatch(controller, 1)
        val lock = latestWakeLock()
        assertTrue(lock.isHeld)
        val alert = privateRunnable(controller, "timerAlert")

        Thread.sleep(1_050)
        val vibrator = Shadows.shadowOf(context.getSystemService(VibratorManager::class.java).defaultVibrator)
        vibrator.setHasVibrator(true)
        alert.run()
        idle()
        assertTrue(vibrator.isVibrating)
        assertFalse(lock.isHeld)
        val finished = store.readSnapshot()?.setTimers?.get("plank-1")
        assertNull(finished?.startedAt)
        assertEquals(1, finished?.stoppedSeconds)

        // The page's own countdown reaching the same run later finds it claimed and stays silent.
        assertFalse(store.claimSetTimerAlert("plank-1", startedAt))
    }

    @Test
    fun `a countdown paused with its workout arms no alert and holds no wake lock`() {
        val paused = SetTimerSnapshot(startedAt = now(), targetSeconds = 30, pausedAt = now())
        store.saveSnapshot(snapshot(restEndsAt = null, generation = null).let {
            it.copy(session = it.session.copy(pausedAt = "2026-09-27T10:00:00Z"), setTimers = mapOf("plank-1" to paused))
        })
        val controller = newService()
        dispatch(controller, 1)
        assertNull(privateField(controller, "timerAlert"))
        assertTrue(ShadowPowerManager.getLatestWakeLock()?.isHeld != true)
    }

    @Test
    fun `background refresh follows an open workout and checks just before a rest ends`() {
        val at = 1_000_000L
        // Between sets the phone can still log a set or start a rest.
        assertEquals(15_000L, PhoneCheckTiming.refreshDelayMs(snapshot(null, null), at))
        assertEquals(15_000L, PhoneCheckTiming.refreshDelayMs(snapshot(at + 120_000, "g"), at))
        // Within one interval of the end, the next check lands two seconds before the deadline.
        assertEquals(6_000L, PhoneCheckTiming.refreshDelayMs(snapshot(at + 8_000, "g"), at))
        // Too close to check ahead of the buzz: fall back to the steady interval, never a busy loop.
        assertEquals(15_000L, PhoneCheckTiming.refreshDelayMs(snapshot(at + 1_500, "g"), at))
        // A paused workout only waits to be resumed.
        val paused = snapshot(at + 10_000, "g").let { it.copy(session = it.session.copy(pausedAt = "2026-01-01T00:00:00Z")) }
        assertEquals(30_000L, PhoneCheckTiming.refreshDelayMs(paused, at))
        assertEquals(15_000L, PhoneCheckTiming.refreshDelayMs(snapshot(at - 5_000, "g"), at))
        // A finished workout has nothing left to follow.
        val over = snapshot(null, null).let { it.copy(session = it.session.copy(active = false), pendingFinish = true) }
        assertNull(PhoneCheckTiming.refreshDelayMs(over, at))
    }

    @Test
    fun `an untouched workout or an unreachable server is asked less often, but never late for a rest`() {
        val at = 1_000_000L
        val open = snapshot(null, null)
        val tenMinutes = 10 * 60_000L
        assertEquals(15_000L, PhoneCheckTiming.refreshDelayMs(open, at, quietMs = tenMinutes - 1))
        assertEquals(60_000L, PhoneCheckTiming.refreshDelayMs(open, at, quietMs = tenMinutes))
        // One dropped request is nothing; a run of them slows the polling down.
        assertEquals(10_000L, PhoneCheckTiming.refreshDelayMs(open, at, failures = 1))
        assertEquals(30_000L, PhoneCheckTiming.refreshDelayMs(open, at, failures = 2))
        val paused = open.copy(session = open.session.copy(pausedAt = "2026-01-01T00:00:00Z"))
        assertEquals(60_000L, PhoneCheckTiming.refreshDelayMs(paused, at, quietMs = tenMinutes))
        // The check just before a rest ends holds at every pace.
        assertEquals(38_000L, PhoneCheckTiming.refreshDelayMs(snapshot(at + 40_000, "g"), at, quietMs = tenMinutes))
        assertEquals(18_000L, PhoneCheckTiming.refreshDelayMs(snapshot(at + 20_000, "g"), at, failures = 5))
    }

    @Test
    fun `a rest adopted from the phone is armed by the running service without another foreground start`() {
        store.saveSnapshot(snapshot(restEndsAt = null, generation = null))
        val controller = newService()
        dispatch(controller, 1)
        assertNull(privateField(controller, "restAlert"))
        // Between sets the CPU stays up for a while, so a set logged on the phone still gets here.
        assertTrue(latestWakeLock().isHeld)
        val application = Shadows.shadowOf(RuntimeEnvironment.getApplication())
        while (application.nextStartedService != null) { /* drain earlier starts */ }

        store.saveSnapshot(snapshot(restEndsAt = now() + 60_000, generation = "phone-rest"))
        WorkoutOngoingService.startRest(context, "Test workout")
        idle()

        assertNotNull(privateField(controller, "restAlert"))
        assertNull(application.nextStartedService)

        store.saveSnapshot(snapshot(restEndsAt = null, generation = null))
        WorkoutOngoingService.start(context, "Test workout")
        idle()
        assertNull(privateField(controller, "restAlert"))
    }

    @Test
    fun `a pending-finish workout arms no rest alert even if a stale rest deadline remains`() {
        val pendingFinish = snapshot(restEndsAt = now() + 60_000, generation = "stale").copy(
            session = WorkoutSession(id = "workout-test", name = "Test workout", active = false),
            pendingFinish = true
        )
        store.saveSnapshot(pendingFinish)
        val controller = newService()
        dispatch(controller, 1)
        assertNull(privateField(controller, "restAlert"))
        assertTrue(ShadowPowerManager.getLatestWakeLock()?.isHeld != true)
    }

    @Test
    fun `a second running countdown is armed once the first one has finished`() {
        val first = SetTimerSnapshot(startedAt = now() - 1_000, targetSeconds = 1)
        val second = SetTimerSnapshot(startedAt = now(), targetSeconds = 600)
        store.saveSnapshot(snapshot(restEndsAt = null, generation = null).copy(setTimers = mapOf("a" to first, "b" to second)))
        val controller = newService()
        dispatch(controller, 1)

        privateRunnable(controller, "timerAlert").run()

        assertNotNull(privateField(controller, "timerAlert"))
    }

    @Test
    fun `the chip says rest complete for a moment, then counts the workout again without another change`() {
        val open = snapshot(restEndsAt = null, generation = null).let { it.copy(session = it.session.copy(startedAt = "2026-09-27T09:00:00Z")) }
        store.saveSnapshot(open.copy(restEndsAtEpochMs = now() + 50, restGeneration = "rest"))
        val controller = newService()
        dispatch(controller, 1)
        val alert = restAlert(controller)
        Thread.sleep(80)
        alert.run()
        assertEquals("Rest complete • Tap to return", chipText())
        Shadows.shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(16))
        assertEquals("Workout active • Tap to return", chipText())
    }

    @Test
    fun `the watch stays awake until rest complete is taken down`() {
        store.saveSnapshot(snapshot(restEndsAt = now() + 50, generation = "rest"))
        val controller = newService()
        dispatch(controller, 1)
        val alert = restAlert(controller)
        // Nobody has touched the workout for longer than a change alone keeps the watch awake.
        WorkoutOngoingService::class.java.getDeclaredField("changedAtMs").apply { isAccessible = true }
            .setLong(controller.get(), SystemClock.elapsedRealtime() - 600_000)
        Thread.sleep(80)
        alert.run()
        assertEquals("Rest complete • Tap to return", chipText())
        assertTrue(latestWakeLock().isHeld)
    }

    @Test
    fun `allowing notifications shows the workout again though nothing in it changed`() {
        store.saveSnapshot(snapshot(restEndsAt = null, generation = null))
        val controller = newService()
        dispatch(controller, 1)
        val application = Shadows.shadowOf(RuntimeEnvironment.getApplication())
        while (application.nextStartedService != null) Unit
        context.getSystemService(NotificationManager::class.java).cancelAll()

        WorkoutOngoingService.start(context, "Test workout")
        idle()
        assertNull("An unchanged workout is not posted again", application.nextStartedService)

        WorkoutOngoingService.showAgain(context, "Test workout")
        controller.withIntent(requireNotNull(application.nextStartedService)).startCommand(0, 2)
        assertEquals("Workout active • Tap to return", chipText())
    }

    @Test
    fun `a start that arrives after its workout is gone ends itself`() {
        store.clearAll()
        val controller = newService()
        dispatch(controller, 7)
        assertTrue(Shadows.shadowOf(controller.get()).isStoppedBySelf)
        assertEquals(7, Shadows.shadowOf(controller.get()).stopSelfId)
    }

    @Test
    fun `the dimmed screen hands the wait for the phone to the service at once`() {
        store.saveSnapshot(snapshot(restEndsAt = null, generation = null))
        val controller = newService()
        dispatch(controller, 1)
        (privateField(controller, "pollJob") as kotlinx.coroutines.Job).cancel()
        @Suppress("UNCHECKED_CAST")
        val changed = privateField(controller, "changed") as kotlinx.coroutines.channels.Channel<Unit>
        changed.tryReceive()

        WorkoutOngoingService.screenLeft()

        assertTrue(changed.tryReceive().isSuccess)
    }

    @Test
    fun `a set that starts no rest takes rest complete off the chip at once`() {
        store.saveSnapshot(snapshot(restEndsAt = now() + 50, generation = "rest"))
        val controller = newService()
        dispatch(controller, 1)
        val alert = restAlert(controller)
        Thread.sleep(80)
        alert.run()
        assertEquals("Rest complete • Tap to return", chipText())
        WorkoutOngoingService.update(context, "Test workout")
        idle()
        assertEquals("Workout active • Tap to return", chipText())
    }

    @Test
    fun `a quiet workout is checked on by waking the watch, until it is paused away, finished or forgotten`() {
        store.saveSnapshot(snapshot(restEndsAt = null, generation = null))
        val controller = newService()
        dispatch(controller, 1)
        val alarms = Shadows.shadowOf(context.getSystemService(AlarmManager::class.java))
        val first = alarms.scheduledAlarms.single()
        assertEquals(AlarmManager.ELAPSED_REALTIME_WAKEUP, first.type)
        // The wake lock covers two minutes after a change; the check follows a minute later.
        assertEquals(180_000.0, (first.triggerAtMs - SystemClock.elapsedRealtime()).toDouble(), 2_000.0)

        // A rest starting moves it behind the buzz, which the CPU is held for.
        store.saveSnapshot(snapshot(restEndsAt = now() + 300_000, generation = "rest"))
        WorkoutOngoingService.startRest(context, "Test workout")
        idle()
        assertEquals(370_000.0, (alarms.scheduledAlarms.single().triggerAtMs - SystemClock.elapsedRealtime()).toDouble(), 2_000.0)

        controller.destroy()
        controllers.remove(controller)
        assertTrue(alarms.scheduledAlarms.isEmpty())
    }

    @Test
    fun `each check asks once, lets the watch sleep again and plans the next, but not for a forgotten workout`() {
        val alarms = Shadows.shadowOf(context.getSystemService(AlarmManager::class.java))
        var asked = 0
        var quiet = 5 * 60_000L
        val check = QuietWorkoutCheck(context, Handler(Looper.getMainLooper()), CoroutineScope(Dispatchers.Unconfined), { quiet }) {
            asked++
            assertTrue("The CPU is held while asking", latestWakeLock().isHeld)
            error("offline")
        }
        check.scheduleAfter(0L)
        fireAlarm(alarms)
        assertEquals(1, asked)
        assertFalse(latestWakeLock().isHeld)
        assertEquals("A failed check does not end the checks", 1, alarms.scheduledAlarms.size)

        quiet = QuietWorkoutCheck.FORGOTTEN_AFTER_MS
        fireAlarm(alarms)
        assertEquals(2, asked)
        assertTrue(alarms.scheduledAlarms.isEmpty())
        check.stop()
    }

    @Test
    fun `with exact alarms allowed the check is allowed while idle, so Doze cannot hold it back`() {
        ShadowAlarmManager.setCanScheduleExactAlarms(true)
        try {
            val alarms = Shadows.shadowOf(context.getSystemService(AlarmManager::class.java))
            var asked = 0
            val check = QuietWorkoutCheck(context, Handler(Looper.getMainLooper()), CoroutineScope(Dispatchers.Unconfined), { 5 * 60_000L }) {
                asked++
            }
            check.scheduleAfter(0L)
            val alarm = alarms.scheduledAlarms.single()
            assertTrue(alarm.isAllowWhileIdle)
            assertEquals(AlarmManager.ELAPSED_REALTIME_WAKEUP, alarm.type)
            // It goes to the receiver, delivered here by hand: Robolectric does not route an explicit
            // broadcast to a manifest receiver without an intent filter.
            assertEquals(QuietWorkoutCheck.Alarm::class.java.name, Shadows.shadowOf(alarm.operation).savedIntent.component?.className)
            QuietWorkoutCheck.Alarm().onReceive(context, Shadows.shadowOf(alarm.operation).savedIntent)
            idle()
            assertEquals(1, asked)
            assertEquals("The next check is set the same way", true, alarms.scheduledAlarms.single().isAllowWhileIdle)
            check.stop()
            assertTrue(alarms.scheduledAlarms.isEmpty())
        } finally {
            ShadowAlarmManager.setCanScheduleExactAlarms(false)
        }
    }

    @Test
    fun `a sleeping watch looks in often enough to find the shortest rest the workout can start`() {
        fun resting(seconds: Int, paused: String? = null) = snapshot(null, null).let {
            it.copy(session = it.session.copy(pausedAt = paused, exercises = listOf(
                WorkoutExercise(id = "e", name = "Row", restSeconds = seconds, sets = listOf(WorkoutSet(id = "s"))))))
        }
        assertEquals(60_000L, QuietWorkoutCheck.intervalFor(resting(180)))
        assertEquals(50_000L, QuietWorkoutCheck.intervalFor(resting(60)))
        assertEquals(35_000L, QuietWorkoutCheck.intervalFor(resting(45)))
        assertEquals("Never a busy loop", 20_000L, QuietWorkoutCheck.intervalFor(resting(10)))
        assertEquals("No rest can start while paused", 60_000L, QuietWorkoutCheck.intervalFor(resting(45, "2026-01-01T00:00:00Z")))
        assertEquals(60_000L, QuietWorkoutCheck.intervalFor(null))

        store.saveSnapshot(resting(45))
        dispatch(newService(), 1)
        val alarm = Shadows.shadowOf(context.getSystemService(AlarmManager::class.java)).scheduledAlarms.single()
        assertEquals(155_000.0, (alarm.triggerAtMs - SystemClock.elapsedRealtime()).toDouble(), 2_000.0)
    }

    @Test
    fun `opening the app takes a forgotten workout up again and leaves a followed one its own time`() {
        store.saveSnapshot(snapshot(restEndsAt = null, generation = null))
        val controller = newService()
        dispatch(controller, 1)
        val alarms = Shadows.shadowOf(context.getSystemService(AlarmManager::class.java))
        val planned = alarms.scheduledAlarms.single().triggerAtMs
        WorkoutOngoingService.screenSeen()
        idle()
        assertEquals(planned, alarms.scheduledAlarms.single().triggerAtMs)

        (privateField(controller, "quietCheck") as QuietWorkoutCheck).cancel()
        assertTrue(alarms.scheduledAlarms.isEmpty())
        WorkoutOngoingService.screenSeen()
        idle()
        assertEquals(1, alarms.scheduledAlarms.size)
    }

    @Test
    fun `alerts long past their moment are settled without a buzz`() {
        val vibrator = Shadows.shadowOf(context.getSystemService(VibratorManager::class.java).defaultVibrator)
        vibrator.setHasVibrator(true)
        val hourAgo = now() - 3_600_000
        store.saveSnapshot(snapshot(restEndsAt = hourAgo, generation = "old").copy(
            setTimers = mapOf("plank" to SetTimerSnapshot(startedAt = hourAgo, targetSeconds = 30))))
        dispatch(newService(), 1)
        idle()
        assertFalse(vibrator.isVibrating)
        assertEquals("old", store.readSnapshot()?.alertedRestGeneration)
        assertEquals(30, store.readSnapshot()?.setTimers?.get("plank")?.stoppedSeconds)
        assertEquals("Workout active • Tap to return", chipText())

        assertTrue(alertStillMatters(now() - 5_000))
        assertFalse(alertStillMatters(now() - 60_000))
    }

    private fun fireAlarm(alarms: ShadowAlarmManager) {
        alarms.fireAlarm(alarms.scheduledAlarms.single())
        idle()
    }

    private fun chipText(): String? = Shadows.shadowOf(context.getSystemService(NotificationManager::class.java))
        .allNotifications.single().extras.getString(Notification.EXTRA_TEXT)

    private fun privateField(controller: ServiceController<WorkoutOngoingService>, name: String): Any? {
        val field = WorkoutOngoingService::class.java.getDeclaredField(name)
        field.isAccessible = true
        return field.get(controller.get())
    }

    private fun privateRunnable(controller: ServiceController<WorkoutOngoingService>, name: String): Runnable =
        requireNotNull(privateField(controller, name) as? Runnable)

    private fun newService(): ServiceController<WorkoutOngoingService> =
        Robolectric.buildService(WorkoutOngoingService::class.java).create().also(controllers::add)

    private fun dispatch(controller: ServiceController<WorkoutOngoingService>, startId: Int) {
        controller.startCommand(0, startId)
    }

    private fun idle() = Shadows.shadowOf(Looper.getMainLooper()).idle()

    private fun now() = System.currentTimeMillis()

    private fun restAlert(controller: ServiceController<WorkoutOngoingService>): Runnable {
        val field = WorkoutOngoingService::class.java.getDeclaredField("restAlert")
        field.isAccessible = true
        return requireNotNull(field.get(controller.get()) as? Runnable)
    }

    private fun latestWakeLock(): PowerManager.WakeLock =
        requireNotNull(ShadowPowerManager.getLatestWakeLock())

    private fun snapshot(restEndsAt: Long?, generation: String?) = WorkoutSnapshot(
        session = WorkoutSession(id = "workout-test", name = "Test workout"),
        unit = "kg",
        defaultRestSeconds = 90,
        activeExerciseId = "exercise-1",
        restEndsAtEpochMs = restEndsAt,
        restGeneration = generation
    )
}
