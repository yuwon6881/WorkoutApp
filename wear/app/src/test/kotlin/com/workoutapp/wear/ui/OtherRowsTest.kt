package com.workoutapp.wear.ui

import com.workoutapp.wear.data.SetPrescription
import com.workoutapp.wear.data.SetSuggestion
import com.workoutapp.wear.data.WorkoutExercise
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.data.WorkoutSet
import com.workoutapp.wear.ui.FakeWorkouts.snapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Expected values come from the phone's `web/src/lib/otherRows.test.ts` on the same workouts. */
class OtherRowsTest {
    private val twenty = SetPrescription(repMin = 20, repMax = 20, rir = "0")
    private val ten = SetPrescription(repMin = 10, repMax = 10, rir = "0")

    /** A set as the server sends it to a row with no history: the program's reps, no load and no effort. */
    private fun first(id: String, plan: SetPrescription) =
        WorkoutSet(id = id, reps = plan.repMin, suggestion = SetSuggestion(suggestedReps = plan.repMin, reason = "No comparable completed set found."))

    private fun started(id: String, load: Double, reps: Int, rir: String, fromOtherGym: Boolean = false) = WorkoutSet(
        id = id, weightKg = load, reps = reps, rpe = 10.0 - rir.toInt(), rir = rir,
        suggestion = SetSuggestion(suggestedLoadKg = load, suggestedReps = reps, sourceSessionId = "last", fromOtherGym = fromOtherGym)
    )

    private fun WorkoutSet.logged(load: Double, count: Int, reserve: String) =
        copy(done = true, weightKg = load, reps = count, rir = reserve, rpe = 10.0 - reserve.toInt())

    private fun row(id: String, plan: SetPrescription, set: WorkoutSet = first(id, plan), exerciseId: String? = "pec-deck", name: String = "Reverse Pec Deck",
                    trackingMode: String = "reps") = WorkoutExercise(id = id, exerciseId = exerciseId, name = name, loadStepKg = 2.5,
        prescription = listOf(plan), sets = listOf(set), trackingMode = trackingMode)

    private fun aim(first: WorkoutExercise, later: WorkoutExercise): AimedInputs? {
        val session = WorkoutSession(templateId = "day", exercises = listOf(first, later))
        return liveAim(snapshot(session = session, activeExerciseId = later.id), later)[0]
    }

    @Test
    fun theLaterRowStartsFromTheSetLoggedInTheFirst() {
        val done = row("a", twenty, first("a", twenty).logged(19.0, 20, "3"))
        assertEquals(AimedInputs(24.0, 10, 9.0, "1"), aim(done, row("b", ten)))
        assertNull(aim(row("a", twenty), row("b", ten)))
        val model = activeSetModel(snapshot(
            session = WorkoutSession(templateId = "day", exercises = listOf(done, row("b", ten))), activeExerciseId = "b"
        ))
        assertEquals(24.0, model.startingLoad!!, 0.0)
        assertEquals(10, model.startingReps)
    }

    @Test
    fun aStartFromAnotherGymGivesWayAndAnOwnHistoryDoesNot() {
        val target = SetPrescription(repMin = 4, repMax = 6, rir = "1")
        val done = row("a", target, started("a", 97.5, 4, "1", fromOtherGym = true).logged(120.0, 7, "1"))
        assertEquals(AimedInputs(120.0, 6, 9.0, "1"), aim(done, row("b", target, started("b", 97.5, 4, "1", fromOtherGym = true))))
        assertNull(aim(done, row("b", target, started("b", 97.5, 4, "1"))))
    }

    @Test
    fun aWeightTakenFromTodayStillSaysWhereLastTimeWas() {
        val target = SetPrescription(repMin = 4, repMax = 6, rir = "1")
        fun start(id: String) = started(id, 97.5, 4, "1", fromOtherGym = true).let {
            it.copy(suggestion = it.suggestion!!.copy(previousLoadKg = 110.0, previousReps = 10, previousRir = "2"))
        }
        val session = WorkoutSession(templateId = "day", exercises = listOf(
            row("a", target, start("a").logged(120.0, 7, "1")), row("b", target, start("b"))
        ))
        val model = activeSetModel(snapshot(session = session, activeExerciseId = "b"))
        assertEquals(120.0, model.startingLoad!!, 0.0)
        assertEquals("Other gym", setContext(model, "kg")!!.label)
        assertEquals("110 kg × 10 · 2 RIR", setContext(model, "kg")!!.values.first())
    }

    @Test
    fun aChosenWeightAnotherExerciseAndAnotherTechniqueAreLeftAlone() {
        val done = row("a", ten, first("a", ten).logged(20.0, 10, "0"))
        assertNull(aim(done, row("b", ten, first("b", ten).copy(weightKg = 40.0))))
        assertNull(aim(done, row("b", ten, exerciseId = "cable-fly")))
        assertNull(aim(done, row("b", ten.copy(notes = "Drop set"))))
        val written = done.copy(exerciseId = null, name = "Cable row")
        assertEquals(20.0, aim(written, row("b", ten, exerciseId = null, name = "cable row "))!!.weightKg!!, 0.0)
    }

    @Test
    fun theClosestPlannedResultIsReadAndOfEqualsTheLast() {
        val five = SetPrescription(repMin = 5, repMax = 5, rir = "2")
        val light = SetPrescription(repMin = 10, repMax = 10, rir = "2")
        val done = row("a", five).copy(
            prescription = listOf(five, light, light),
            sets = listOf(first("a0", five).logged(100.0, 5, "2"), first("a1", light).logged(80.0, 10, "2"), first("a2", light).logged(75.0, 10, "2"))
        )
        assertEquals(AimedInputs(100.0, 5, 8.0, "2"), aim(done, row("b", five)))
        assertEquals(AimedInputs(75.0, 10, 8.0, "2"), aim(done, row("b", light)))
    }

    @Test
    fun aSetForMaxRepsAndALoadedHoldTakeTheLoadAlone() {
        val open = SetPrescription(repMin = 1, repMax = 1, repsText = "AMRAP", rir = "0")
        val done = row("a", ten, first("a", ten).logged(20.0, 10, "0"))
        val later = row("b", open, first("b", open).copy(reps = null))
        assertEquals(20.0, carriedLoadKg(later, 0, listOf(done))!!, 0.0)
        assertNull(carriedLoadKg(later, 0))

        val hold = SetPrescription(repMin = 30, repMax = 30)
        fun held(id: String, load: Double?) = row(id, hold, WorkoutSet(id = id, weightKg = load, durationSeconds = 30, done = load != null), trackingMode = "duration")
        assertEquals(32.0, carriedLoadKg(held("b", null), 0, listOf(held("a", 32.0)))!!, 0.0)
        assertTrue(LiveAim.aimedSets(held("b", null), true, null, "kg", listOf(held("a", 32.0))).isEmpty())
    }
}
