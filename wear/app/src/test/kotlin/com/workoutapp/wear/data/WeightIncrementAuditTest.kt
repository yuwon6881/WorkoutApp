package com.workoutapp.wear.data

import com.workoutapp.wear.ui.LiveAim
import com.workoutapp.wear.ui.stepLoad
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WeightIncrementAuditTest {
    private val gson = WearGson

    @Test
    fun stepLoad_respects_fixed_load_zero_rounds_drift_and_handles_unsorted_lists() {
        assertEquals(50.0, stepLoad(50.0, 0.0, increase = true)!!, 0.0)
        assertNull(stepLoad(null, 0.0, increase = true))
        assertEquals(0.3, stepLoad(0.2, 0.1, increase = true)!!, 0.0)
        assertEquals(10.0, stepLoad(null, 0.0, increase = true, available = listOf(20.0, 10.0, 15.0))!!, 0.0)
        assertEquals(15.0, stepLoad(11.0, 0.0, increase = true, available = listOf(20.0, 10.0, 15.0))!!, 0.0)
    }

    @Test
    fun canonicalLoad_picks_nearest_listed_weight_and_ignores_list_when_not_editable() {
        val set = WorkoutSet(id = "s1", position = 0, weightKg = null)
        val ex = WorkoutExercise(
            id = "e1",
            name = "Cable Row",
            loadModel = "external",
            availableLoadsKg = listOf(10.001, 10.004),
            sets = listOf(set)
        )
        val snap = WorkoutSnapshot(session = WorkoutSession(exercises = listOf(ex)), unit = "kg", defaultRestSeconds = 90)
        assertEquals(10.004, resolveCanonicalWeightKg(snap, ex, set, 0, isWarmup = false, displayWeight = 10.0035)!!, 0.0)

        val bw = ex.copy(name = "Pull-up", loadModel = "full_bodyweight", availableLoadsKg = listOf(10.0, 20.0))
        val bwSnap = snap.copy(session = WorkoutSession(exercises = listOf(bw)))
        assertEquals(10.0035, resolveCanonicalWeightKg(bwSnap, bw, set, 0, isWarmup = false, displayWeight = 10.0035)!!, 0.0)
    }

    @Test
    fun lostEditSummary_uses_two_decimals_and_qualifiers() {
        val exercise = WorkoutExercise(
            id = "e1",
            name = "DB Curl",
            weightBasis = "per_side",
            sets = listOf(WorkoutSet(id = "s1", position = 0))
        )
        val op = PendingOperation(
            sequence = 1,
            id = "op1",
            type = "set",
            sessionId = "w1",
            setId = "s1",
            revision = 1,
            requestJson = """{"weightKg":61.25,"reps":8,"done":true,"resistanceMode":"external"}""",
            baselineJson = gson.toJson(WorkoutSession(id = "w1", exercises = listOf(exercise))),
            createdAt = "2026-09-25T10:00:00Z",
            attempted = false
        )
        assertEquals("DB Curl 61.25 kg/side × 8", LostEditSummary.describe(op, "kg"))

        val addedOp = op.copy(
            requestJson = """{"weightKg":12.5,"reps":6,"done":true,"resistanceMode":"added"}"""
        )
        assertEquals("DB Curl +12.5 kg × 6", LostEditSummary.describe(addedOp, "kg"))
    }

    @Test
    fun syncMergePolicy_tolerates_load_grid_focus_bodyweight_and_small_weight_drift() {
        val set1 = WorkoutSet(id = "s1", position = 0, weightKg = 60.0, reps = 8, rir = "2", done = true)
        val ex = WorkoutExercise(id = "e1", name = "Bench", loadStepKg = 2.5, sets = listOf(set1))
        val baseline = WorkoutSession(
            id = "w1",
            revision = 4,
            exercises = listOf(ex),
            bodyWeight = BodyWeightReference(80.0),
            activeExerciseId = "e1",
            activeExerciseUpdatedAt = "2026-09-25T10:00:00Z"
        )
        val finishOp = PendingOperation(
            sequence = 2,
            id = "f1",
            type = "finish",
            sessionId = "w1",
            revision = 4,
            requestJson = """{"revision":4,"mutationId":"f1"}""",
            baselineJson = gson.toJson(baseline),
            createdAt = "2026-09-25T10:01:00Z",
            attempted = false
        )
        val remote = baseline.copy(
            revision = 5,
            bodyWeight = BodyWeightReference(80.5),
            activeExerciseId = "e2",
            activeExerciseUpdatedAt = "2026-09-25T10:01:30Z",
            exercises = listOf(ex.copy(loadStepKg = 5.0, availableLoadsKg = listOf(40.0, 50.0, 60.0)))
        )
        assertNotNull(SyncMergePolicy.rebaseFinish(finishOp, remote))

        val setOp = PendingOperation(
            sequence = 1,
            id = "s-op",
            type = "set",
            sessionId = "w1",
            setId = "s1",
            revision = 4,
            requestJson = """{"revision":4,"weightKg":60.002,"reps":8,"rir":"2","done":true}""",
            baselineJson = gson.toJson(baseline),
            createdAt = "2026-09-25T10:00:30Z",
            attempted = true
        )
        assertTrue(SyncMergePolicy.alreadySettled(setOp, baseline))
    }

    @Test
    fun liveAim_keeps_nearest_listed_load_on_each_side_for_wide_equidistant_gaps() {
        val plan = SetPrescription(repMin = 8, repMax = 10, rir = "2")
        val suggestion = SetSuggestion(suggestedLoadKg = 10.0, suggestedReps = 10, sourceSessionId = "prev")
        val exercise = WorkoutExercise(
            id = "e",
            name = "Raise",
            loadModel = "external",
            loadStepKg = 0.0,
            availableLoadsKg = listOf(5.0, 15.0, 20.0),
            prescription = listOf(plan, plan),
            sets = listOf(
                WorkoutSet(id = "a", position = 0, weightKg = 10.0, reps = 14, rpe = 8.0, rir = "2", done = true, suggestion = suggestion),
                WorkoutSet(id = "b", position = 1, weightKg = 10.0, reps = 10, rpe = 8.0, rir = "2", suggestion = suggestion)
            )
        )
        val aimed = LiveAim.aimedSets(exercise, trackRir = true, referenceKg = 80.0, unit = "kg")
        assertEquals(15.0, aimed[1]!!.weightKg!!, 0.001)
    }
}
