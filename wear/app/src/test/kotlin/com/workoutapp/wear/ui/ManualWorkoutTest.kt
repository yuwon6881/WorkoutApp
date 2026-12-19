package com.workoutapp.wear.ui

import com.workoutapp.wear.data.RestPolicy
import com.workoutapp.wear.data.SetPrescription
import com.workoutapp.wear.data.SetSuggestion
import com.workoutapp.wear.data.WearGson
import com.workoutapp.wear.data.WorkoutExercise
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.data.WorkoutSet
import com.workoutapp.wear.data.WorkoutSnapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ManualWorkoutTest {
    private val logged = WorkoutSet(id = "first", weightKg = 40.0, reps = 8, rir = "2", done = true)
    private val next = WorkoutSet(id = "second", position = 1)

    @Test
    fun anAdHocSetDoesNotCarryOverRepsLoadOrEffortAfterLogging() {
        val exercise = WorkoutExercise(id = "press", sets = listOf(logged, next))
        val snapshot = snapshot(exercise)
        val model = activeSetModel(snapshot)

        assertTrue(RestPolicy.shouldRestAfter(snapshot.session, exercise.id, logged.id))
        assertNull(model.startingLoad)
        assertNull(model.startingReps)
        assertNull(model.startingRir)
        assertNull(nextUp(snapshot, model)?.loadDetail)
        assertEquals(SetAction.EnterReps, setAction(model, paused = false, allLogged = false))
        assertEquals(SetAction.Log, setAction(model, paused = false, allLogged = false, reps = 6))
    }

    @Test
    fun aManualSetKeepsItsOwnEnteredValuesButNotHistorySuggestions() {
        val suggestion = SetSuggestion(suggestedLoadKg = 80.0, suggestedReps = 10, previousReps = 9)
        val blank = next.copy(suggestion = suggestion)
        val exercise = WorkoutExercise(id = "press", sets = listOf(logged, blank))
        val model = activeSetModel(snapshot(exercise))
        assertNull(model.startingLoad)
        assertNull(model.startingReps)
        assertNull(model.previousSummary)

        val entered = blank.copy(weightKg = 42.5, reps = 6, rir = "1")
        val filled = activeSetModel(snapshot(exercise.copy(sets = listOf(logged, entered))))
        assertEquals(42.5, filled.startingLoad!!, 0.0)
        assertEquals(6, filled.startingReps)
        assertEquals("1", filled.startingRir)
    }

    @Test
    fun finishCountsLoggedWorkingSetsAndExplainsWhatIsLeftOut() {
        val exercise = WorkoutExercise(id = "press", sets = listOf(logged, next.copy(warmup = true)))
        val session = snapshot(exercise).session
        assertEquals("Save 1 working set.\nUnlogged sets won’t be saved.", finishConfirmationMessage(session, workoutProgress(session)))
        val complete = snapshot(exercise.copy(sets = listOf(logged))).session
        assertEquals("Save 1 working set.", finishConfirmationMessage(complete, workoutProgress(complete)))
        assertEquals("All 1 set logged.", finishConfirmationMessage(complete.copy(templateId = "plan"), workoutProgress(complete)))
    }

    @Test
    fun aSupersetHandoffStillAdvancesWithoutRestOrFillingThePartnerSet() {
        val first = WorkoutExercise(id = "press", sequenceGroup = "A1", sets = listOf(logged))
        val partner = WorkoutExercise(id = "row", sequenceGroup = "A2", sets = listOf(next))
        val snapshot = snapshot(first).let { it.copy(session = it.session.copy(exercises = listOf(first, partner))) }

        assertEquals(partner.id, RestPolicy.nextExerciseId(snapshot.session, first.id, logged.id))
        assertTrue(!RestPolicy.shouldRestAfter(snapshot.session, first.id, logged.id))
        val partnerModel = activeSetModel(snapshot.copy(activeExerciseId = partner.id))
        assertNull(partnerModel.startingLoad)
        assertNull(partnerModel.startingReps)
    }

    @Test
    fun workoutOriginUsesTheWireIdsNotTheWorkoutNameOrContents() {
        fun decode(template: String, program: String) = WearGson.fromJson(
            """{"name":"Morning workout","templateId":$template,"programId":$program,"exercises":[]}""",
            WorkoutSession::class.java
        )
        assertTrue(decode("null", "null").isAdHoc)
        assertTrue(!decode("\"template\"", "null").isAdHoc)
        assertTrue(!decode("null", "\"program\"").isAdHoc)
    }

    @Test
    fun aManualTimedExerciseDoesNotInventATargetAndWarmupOnlyCannotFinish() {
        val timed = WorkoutExercise(
            id = "hold",
            trackingMode = "duration",
            prescription = listOf(SetPrescription(repMin = 45, repMax = 45, repsText = "45 sec")),
            sets = listOf(WorkoutSet(id = "h1", position = 0))
        )
        val timedModel = activeSetModel(snapshot(timed))
        assertNull(timedModel.targetReps)
        assertNull(timedModel.targetSeconds)

        val warmupDone = WorkoutExercise(id = "press", sets = listOf(logged.copy(warmup = true)))
        val doneModel = activeSetModel(snapshot(warmupDone))
        assertEquals(SetAction.AwaitExercises, setAction(doneModel, paused = false, allLogged = true, canFinish = false))
    }

    private fun snapshot(exercise: WorkoutExercise) = WorkoutSnapshot(
        session = WorkoutSession(id = "manual", exercises = listOf(exercise)),
        unit = "kg",
        defaultRestSeconds = 90,
        activeExerciseId = exercise.id
    )
}