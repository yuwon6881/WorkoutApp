package com.workoutapp.wear.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RestPolicyTest {
    @Test
    fun `rest starts after the final working set, as on the phone`() {
        val session = session(exercise("bench", "", listOf(set("s1", 0, done = true))))
        assertTrue(RestPolicy.shouldRestAfter(session, "bench", "s1"))
    }

    @Test
    fun `rest does not start after a final warm-up with nothing following`() {
        val warmup = SetPrescription(10, 10, warmup = true)
        val session = session(exercise("bench", "", listOf(set("s1", 0, done = true)), prescriptions = listOf(warmup)))
        assertFalse(RestPolicy.shouldRestAfter(session, "bench", "s1"))
    }

    @Test
    fun `rest is skipped between superset partners and starts after the round`() {
        val first = exercise("row", "A1", listOf(set("row-1", 0, true), set("row-2", 1)))
        val second = exercise("press", "A2", listOf(set("press-1", 0), set("press-2", 1)))
        val session = session(first, second)

        assertFalse(RestPolicy.shouldRestAfter(session, "row", "row-1"))
        assertTrue(RestPolicy.shouldRestAfter(session, "press", "press-1"))
    }

    @Test
    fun `dropset and myorep notes do not suppress the rest after that set`() {
        val dropExercise = exercise("drop", "", listOf(
            set("drop-1", 0, true), set("drop-2", 1)
        ), notes = listOf("drop set", null))
        val myoExercise = exercise("myo", "", listOf(
            set("myo-1", 0, true), set("myo-2", 1)
        ), notes = listOf("myorep", null))

        assertTrue(RestPolicy.shouldRestAfter(session(dropExercise), "drop", "drop-1"))
        assertTrue(RestPolicy.shouldRestAfter(session(myoExercise), "myo", "myo-1"))
    }

    @Test
    fun `a warm-up between working sets does not give the set before it a rest of its own`() {
        // Matches restAppliesAfter: only a warm-up's own rest is gated; a working set always rests.
        val warmup = SetPrescription(10, 10, warmup = true)
        val exercise = exercise("bench", "", listOf(set("s1", 0, true), set("s2", 1)), prescriptions = listOf(SetPrescription(8, 10), warmup))
        assertTrue(RestPolicy.shouldRestAfter(session(exercise), "bench", "s1"))
    }

    @Test
    fun `a set rests for its own prescribed time when the exercise has no rest timer`() {
        val sets = listOf(set("s1", 0, true), set("s2", 1))
        val planned = exercise("bench", "", sets, prescriptions = listOf(SetPrescription(8, 10, restSeconds = 150), SetPrescription(8, 10, restSeconds = 150)))
        assertEquals(150, RestPolicy.restSecondsAfter(planned, sets[0], accountDefault = 90))
    }

    @Test
    fun `the exercise rest timer wins and the account default fills a gap`() {
        val sets = listOf(set("s1", 0, true), set("s2", 1))
        val timed = exercise("bench", "", sets, prescriptions = listOf(SetPrescription(8, 10, restSeconds = 150), SetPrescription(8, 10)))
            .copy(restSeconds = 120)
        val unplanned = exercise("row", "", sets)
        assertEquals(120, RestPolicy.restSecondsAfter(timed, sets[0], accountDefault = 90))
        assertEquals(75, RestPolicy.restSecondsAfter(unplanned, sets[1], accountDefault = 75))
    }

    @Test
    fun `the last partner hands back to the first partner's open set before leaving the superset`() {
        val first = exercise("row", "A1", listOf(set("row-1", 0, true), set("row-2", 1, true), set("row-3", 2), set("row-4", 3)))
        val second = exercise("press", "A2", listOf(set("press-1", 0, true), set("press-2", 1, true), set("press-3", 2, true)))
        val after = exercise("curl", "", listOf(set("curl-1", 0)))
        val session = session(first, second, after)

        assertEquals("row-3", RestPolicy.nextSet(session, "press", "press-3")?.set?.id)
        assertEquals("row", RestPolicy.nextExerciseId(session, "press", "press-3"))
    }

    @Test
    fun `the next round skips a finished first partner`() {
        val first = exercise("row", "A1", listOf(set("row-1", 0, true)))
        val second = exercise("press", "A2", listOf(set("press-1", 0, true), set("press-2", 1)))
        val third = exercise("curl", "A3", listOf(set("curl-1", 0, true)))
        val session = session(first, second, third)

        assertEquals("press-2", RestPolicy.nextSet(session, "curl", "curl-1")?.set?.id)
        assertTrue(RestPolicy.shouldRestAfter(session, "curl", "curl-1"))
    }

    private fun session(vararg exercises: WorkoutExercise) = WorkoutSession(exercises = exercises.toList())

    private fun exercise(
        id: String,
        sequenceGroup: String,
        sets: List<WorkoutSet>,
        notes: List<String?> = sets.map { null },
        prescriptions: List<SetPrescription> = sets.mapIndexed { index, _ -> SetPrescription(8, 10, notes = notes[index]) }
    ) = WorkoutExercise(
        id = id,
        name = id,
        position = if (sequenceGroup.endsWith("2")) 1 else 0,
        sequenceGroup = sequenceGroup,
        prescription = prescriptions,
        sets = sets
    )

    private fun set(id: String, position: Int, done: Boolean = false) = WorkoutSet(id = id, position = position, done = done)
}
