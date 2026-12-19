package com.workoutapp.wear.ui

import com.workoutapp.wear.ui.FakeWorkouts.snapshot
import org.junit.Assert.assertEquals
import org.junit.Test

class ExercisePlanTest {
    private fun first(plans: Map<String, ExercisePlan>, id: String) = plans.getValue(id).lines.first()

    @Test
    fun `rows say what is done, what is on, and what the next one needs`() {
        val plans = exercisePlans(snapshot(), "bench")
        assertEquals("Now · 1 of 4 sets", first(plans, "bench"))
        assertEquals("Next · 3 × 8–10 · 30 kg", first(plans, "incline"))
        // No load is known for this one, and none is made up.
        assertEquals("3 × 12–15", first(plans, "lateral"))
        assertEquals("3 × 10–12", first(plans, "dips"))
        assertEquals("3 sets", plans.getValue("incline").lines.last())
    }

    @Test
    fun `a superset turns to its partner next, whichever of the two is on`() {
        val midway = snapshot(session = FakeWorkouts.midway, activeExerciseId = "incline")
        val fromFirst = exercisePlans(midway, "incline")
        assertEquals("Done · 4 sets", first(fromFirst, "bench"))
        assertEquals("A2 · Next · 3 × 12–15", first(fromFirst, "lateral"))
        assertEquals(ExercisePlace.Next, exercisePlans(midway, "lateral").getValue("incline").place)
    }

    @Test
    fun `an exercise still warming up shows its working target`() {
        val plans = exercisePlans(snapshot(session = FakeWorkouts.warmupFirst), "incline")
        assertEquals("4 × 6–8 · 40 kg", first(plans, "bench").removePrefix("Next · "))
    }

    @Test
    fun `a completed exercise reads as done even while still selected`() {
        val plans = exercisePlans(snapshot(session = FakeWorkouts.allDone, activeExerciseId = "bench"), "bench")
        assertEquals(ExercisePlace.Done, plans.getValue("bench").place)
        assertEquals("Done · 4 sets", first(plans, "bench"))
    }
}
