package com.workoutapp.wear.service

import android.app.AlarmManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.data.WorkoutStore
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import org.robolectric.shadows.ShadowAlarmManager
import org.robolectric.shadows.ShadowSystemClock

/** What the watch face shows of an open workout once the process, the watch or the lifter's attention has gone. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
@LooperMode(LooperMode.Mode.PAUSED)
class WorkoutReturnTest {
    private lateinit var context: Context
    private lateinit var store: WorkoutStore
    private val alarms get() = Shadows.shadowOf(context.getSystemService(AlarmManager::class.java))

    @Before
    fun setUp() {
        context = RuntimeEnvironment.getApplication()
        store = WorkoutStore.get(context)
        store.clearAll()
        ShadowAlarmManager.setCanScheduleExactAlarms(true)
        startedService()
    }

    @After
    fun tearDown() {
        ShadowAlarmManager.setCanScheduleExactAlarms(false)
        store.clearAll()
    }

    @Test
    fun `an alarm that finds its process gone starts the workout again`() {
        store.saveSnapshot(open())
        QuietWorkoutCheck.Alarm().onReceive(context, Intent())
        assertEquals(WorkoutOngoingService::class.java.name, startedService())
    }

    @Test
    fun `a restarted service refused the foreground comes back on an alarm, once`() {
        store.saveSnapshot(open())
        val restarted = Robolectric.buildService(WorkoutOngoingService::class.java).create()
        Shadows.shadowOf(restarted.get()).setThrowInStartForeground(IllegalStateException("not allowed"))
        assertEquals(Service.START_NOT_STICKY, restarted.get().onStartCommand(null, 0, 1))
        assertTrue(Shadows.shadowOf(restarted.get()).isStoppedBySelf)
        restarted.destroy()
        val back = Shadows.shadowOf(alarms.scheduledAlarms.single().operation).savedIntent
        assertEquals(QuietWorkoutCheck.Alarm::class.java.name, back.component?.className)

        alarms.fireAlarm(alarms.scheduledAlarms.single())
        QuietWorkoutCheck.Alarm().onReceive(context, back)
        assertEquals(WorkoutOngoingService::class.java.name, startedService())

        // Refused even then, the workout waits for the app.
        val returned = Robolectric.buildService(WorkoutOngoingService::class.java).create()
        Shadows.shadowOf(returned.get()).setThrowInStartForeground(IllegalStateException("not allowed"))
        returned.get().onStartCommand(Intent(context, WorkoutOngoingService::class.java), 0, 1)
        returned.destroy()
        assertTrue(alarms.scheduledAlarms.isEmpty())
    }

    @Test
    fun `a restart of the watch or an update puts an open workout back on the watch face`() {
        store.saveSnapshot(open())
        for (action in listOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED)) {
            WorkoutReturn.Boot().onReceive(context, Intent(action))
            assertEquals(WorkoutOngoingService::class.java.name, startedService())
        }
    }

    @Test
    fun `a workout that is over, finished here or long left alone does not come back`() {
        val boot = Intent(Intent.ACTION_BOOT_COMPLETED)
        val open = open()
        val gone = listOf(
            null,
            open.copy(session = open.session.copy(active = false)),
            open.copy(pendingFinish = true),
            open(WorkoutReturn.STILL_TRAINING_SECONDS + 60)
        )
        for (snapshot in gone) {
            store.clearAll()
            snapshot?.let(store::saveSnapshot)
            WorkoutReturn.Boot().onReceive(context, boot)
            assertNull(startedService())
        }
    }

    @Test
    fun `a glance asks about a forgotten workout once in a while and leaves a followed one its own time`() {
        var asked = 0
        val check = QuietWorkoutCheck(context, Handler(Looper.getMainLooper()), CoroutineScope(Dispatchers.Unconfined),
            { QuietWorkoutCheck.FORGOTTEN_AFTER_MS }) { asked++ }
        fun glance(): Int {
            check.glance()
            idle()
            return asked
        }
        assertEquals(1, glance())
        assertTrue("One question, not a new watch over it", alarms.scheduledAlarms.isEmpty())
        assertEquals(1, glance())
        ShadowSystemClock.advanceBy(Duration.ofMillis(QuietWorkoutCheck.GLANCE_EVERY_MS))
        assertEquals(2, glance())

        check.scheduleAfter(60 * 60_000L)
        ShadowSystemClock.advanceBy(Duration.ofMillis(QuietWorkoutCheck.GLANCE_EVERY_MS))
        assertEquals(2, glance())
        check.stop()
        assertEquals(2, glance())
    }

    @Test
    fun `the screen coming on is a glance at the workout`() {
        store.saveSnapshot(open())
        val running = Robolectric.buildService(WorkoutOngoingService::class.java).create()
        running.startCommand(0, 1)
        val check = field(running.get(), "quietCheck") as QuietWorkoutCheck
        check.cancel()
        context.sendBroadcast(Intent(Intent.ACTION_SCREEN_ON))
        idle()
        assertNotNull(field(check, "askedAtMs"))
        running.destroy()
    }

    private fun field(owner: Any, name: String): Any? =
        owner.javaClass.getDeclaredField(name).apply { isAccessible = true }.get(owner)

    private fun idle() = Shadows.shadowOf(Looper.getMainLooper()).idle()

    /** The service started last since this was last asked. */
    private fun startedService(): String? {
        val application = Shadows.shadowOf(RuntimeEnvironment.getApplication())
        return generateSequence { application.nextStartedService }.lastOrNull()?.component?.className
    }

    private fun open(trainedSeconds: Long = 40 * 60) = WorkoutSnapshot(
        session = WorkoutSession(id = "workout-test", name = "Test workout", startedAt = Instant.now().minusSeconds(trainedSeconds).toString()),
        unit = "kg",
        defaultRestSeconds = 90,
        activeExerciseId = "exercise-1"
    )
}
