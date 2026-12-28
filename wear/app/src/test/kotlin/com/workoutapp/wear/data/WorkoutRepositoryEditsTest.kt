package com.workoutapp.wear.data

import android.content.Context
import androidx.work.Configuration
import androidx.work.WorkManager
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** What an edit made on the watch stores and queues. The watch is not paired here, so nothing is sent. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkoutRepositoryEditsTest {
    private lateinit var repository: WorkoutRepository

    @Before
    fun setUp() {
        val context: Context = RuntimeEnvironment.getApplication()
        if (!WorkManager.isInitialized()) {
            val idle = Executor { }
            WorkManager.initialize(context, Configuration.Builder().setExecutor(idle).setTaskExecutor(Executors.newSingleThreadExecutor()).build())
        }
        repository = WorkoutRepository(context, "http://127.0.0.1:1")
        repository.store.clearAll()
    }

    @After
    fun tearDown() = repository.store.clearAll()

    @Test
    fun `more rest asked for after the rest ended starts no new one`() {
        repository.store.saveSnapshot(snapshot(row))

        assertNull(repository.extendRest(30)?.restEndsAtEpochMs)

        assertTrue(repository.store.pendingOperations().isEmpty())
    }

    @Test
    fun `with effort hidden a logged set keeps the effort it holds, to the half point`() {
        repository.store.saveSnapshot(snapshot(row).copy(trackRir = false))

        repository.logSet("row", "row-1", reps = 9, displayWeight = 60.0, rir = "3")

        val sent = lastRequest()
        assertEquals(7.5, sent["rpe"].asDouble, 0.0)
        assertTrue(sent["rir"].isJsonNull)
        assertEquals(7.5, storedSet("row-1").rpe!!, 0.0)
    }

    @Test
    fun `with effort shown the choice on the watch is saved`() {
        repository.store.saveSnapshot(snapshot(row))

        repository.logSet("row", "row-1", reps = 9, displayWeight = 60.0, rir = "3")

        assertEquals("3", lastRequest()["rir"].asString)
        assertEquals(7.0, storedSet("row-1").rpe!!, 0.0)
    }

    @Test
    fun `a corrected hold replaces the time its timer stopped at`() {
        repository.store.saveSnapshot(snapshot(plank).copy(setTimers = mapOf(
            "plank-1" to SetTimerSnapshot(stoppedSeconds = 40),
            "plank-2" to SetTimerSnapshot(startedAt = 1_000L, targetSeconds = 60)
        )))

        repository.saveSetDraft("plank", "plank-1", reps = null, displayWeight = null, rir = null, durationSeconds = 50)

        assertEquals(50, storedSet("plank-1").durationSeconds)
        assertEquals(setOf("plank-2"), repository.store.readSnapshot()?.setTimers?.keys)
    }

    private fun lastRequest(): JsonObject =
        JsonParser.parseString(repository.store.pendingOperations().last().requestJson).asJsonObject

    private fun storedSet(id: String): WorkoutSet =
        repository.store.readSnapshot()!!.session.exercises.flatMap { it.sets }.single { it.id == id }

    private fun snapshot(exercise: WorkoutExercise) = WorkoutSnapshot(
        session = WorkoutSession(id = "session-1", name = "Pull", revision = 3, startedAt = "2026-12-28T10:00:00Z", exercises = listOf(exercise)),
        unit = "kg", defaultRestSeconds = 90, activeExerciseId = exercise.id, restEndsAtEpochMs = null, restGeneration = null
    )

    private val row = WorkoutExercise(id = "row", name = "Barbell Row", sets = listOf(
        WorkoutSet(id = "row-1", position = 0, weightKg = 60.0, reps = 8, rpe = 7.5),
        WorkoutSet(id = "row-2", position = 1, weightKg = 60.0, reps = 8)
    ))
    private val plank = WorkoutExercise(id = "plank", name = "Plank", trackingMode = "duration", loadModel = "bodyweight_context_only", sets = listOf(
        WorkoutSet(id = "plank-1", position = 0), WorkoutSet(id = "plank-2", position = 1)
    ))
}
