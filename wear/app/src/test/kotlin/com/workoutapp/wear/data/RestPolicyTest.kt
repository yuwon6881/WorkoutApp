package com.workoutapp.wear.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RestPolicyTest {
    @Test
    fun `rest does not start after the final remaining working set, as on the phone`() {
        val session = session(exercise("bench", "", listOf(set("s1", 0, done = true)))).copy(templateId = "template")
        assertFalse(RestPolicy.shouldRestAfter(session, "bench", "s1"))
    }

    @Test
    fun `undo ends only a rest this watch started`() {
        val ownRest = SessionRest(generation = "g", status = "running", originDeviceId = "watch")
        val phoneRest = ownRest.copy(originDeviceId = "phone")
        assertFalse(RestPolicy.undoKeepsRest(logging = false, rest = ownRest, deviceId = "watch"))
        assertTrue(RestPolicy.undoKeepsRest(logging = false, rest = phoneRest, deviceId = "watch"))
        assertFalse(RestPolicy.undoKeepsRest(logging = true, rest = phoneRest, deviceId = "watch"))
    }

    @Test
    fun `a planned workout that lost its plan links is not taken for an empty one`() {
        val orphaned = session(exercise("bench", "", listOf(set("s1", 0, done = true)))).copy(manual = false)
        assertFalse(orphaned.isAdHoc)
        assertFalse(RestPolicy.shouldRestAfter(orphaned, "bench", "s1"))
        assertTrue(session().copy(manual = true).isAdHoc)
        assertTrue(session().isAdHoc)
    }

    @Test
    fun `an empty workout rests after its last set so far, as on the phone`() {
        val session = session(exercise("bench", "", listOf(set("s1", 0, done = true))))
        assertTrue(RestPolicy.shouldRestAfter(session, "bench", "s1"))
    }

    @Test
    fun `the bar length grows only past the longest the rest has been`() {
        // 90 seconds, 10 gone, then -30 and +30: 80 left of the same 90.
        assertEquals(90_000L, RestPolicy.extendedLength(90_000, 80_000))
        assertEquals(110_000L, RestPolicy.extendedLength(90_000, 109_400))
        assertEquals(30_000L, RestPolicy.extendedLength(null, 29_990))
    }

    @Test
    fun `the watch moves on with a set logged on the phone and stays put otherwise`() {
        val bench = exercise("bench", "", listOf(set("b1", 0, done = true), set("b2", 1, done = false)))
        val curl = exercise("curl", "", listOf(set("c1", 0, done = false)))
        val before = session(bench, curl)
        val benchDone = bench.copy(sets = bench.sets.map { it.copy(done = true) })

        assertEquals("curl", RestPolicy.followedExerciseId(before, session(benchDone, curl)))
        assertEquals("bench", RestPolicy.followedExerciseId(before, session(bench, curl.copy(sets = curl.sets.map { it.copy(done = true) }))))
        assertEquals(null, RestPolicy.followedExerciseId(before, before))
    }

    @Test
    fun `an exercise with nothing left leads to the next one, and the last one stays`() {
        val done = exercise("bench", "", listOf(set("b1", 0, done = true)))
        val open = exercise("curl", "", listOf(set("c1", 0, done = false)))
        val empty = exercise("added", "", emptyList())
        assertEquals("curl", RestPolicy.openExerciseId(session(done, open), "bench"))
        assertEquals("An exercise skipped earlier", "curl", RestPolicy.openExerciseId(session(open, done), "bench"))
        assertEquals("curl", RestPolicy.openExerciseId(session(done, open), "curl"))
        assertEquals("Its sets are still to be added", "added", RestPolicy.openExerciseId(session(empty, open), "added"))
        assertEquals("bench", RestPolicy.openExerciseId(session(done), "bench"))
    }

    @Test
    fun `rest starts after the last exercise when an earlier exercise still has open sets`() {
        val earlier = exercise("bench", "", listOf(set("b1", 0, done = false)))
        val last = exercise("curl", "", listOf(set("c1", 0, done = true)))
        val session = session(earlier, last)
        assertEquals("b1", RestPolicy.nextSet(session, "curl", "c1")?.set?.id)
        assertTrue(RestPolicy.shouldRestAfter(session, "curl", "c1"))
    }

    @Test
    fun `rest does not start after a final warm-up with nothing following in a planned workout`() {
        val warmup = SetPrescription(10, 10, warmup = true)
        val session = session(exercise("bench", "", listOf(set("s1", 0, done = true)), prescriptions = listOf(warmup)))
            .copy(templateId = "template")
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
    fun `the shortest rest still to come reads open sets only and leaves out sets without one`() {
        val quick = exercise("quick", "", listOf(set("q1", 0, done = true))).copy(restSeconds = 20)
        val none = exercise("none", "", listOf(set("n1", 0))).copy(restSeconds = 0)
        val long = exercise("long", "", listOf(set("l1", 0))).copy(restSeconds = 180)
        fun shortest(vararg exercises: WorkoutExercise) =
            RestPolicy.shortestRestSeconds(WorkoutSession(id = "s", name = "s", exercises = exercises.toList()), 90)
        assertEquals(180, shortest(quick, none, long))
        assertEquals(90, shortest(quick, long, exercise("default", "", listOf(set("d1", 0)))))
        assertEquals(null, shortest(quick, none))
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

    @Test
    fun `superset finishes A warm-ups then pairs working rounds by working-set number`() {
        val a = withWarmups("A", "A1", 0, warmups = 2, working = 3)
        val b = withWarmups("B", "A2", 1, warmups = 0, working = 3)
        assertEquals(
            listOf("A:W1", "A:W2", "rest", "A:1", "B:1", "rest", "A:2", "B:2", "rest", "A:3", "B:3"),
            walk(listOf(a, b))
        )
    }

    @Test
    fun `superset runs equal warm-ups together before round 1`() {
        val a = withWarmups("A", "A1", 0, warmups = 2, working = 2)
        val b = withWarmups("B", "A2", 1, warmups = 2, working = 2)
        assertEquals(
            listOf("A:W1", "A:W2", "B:W1", "B:W2", "rest", "A:1", "B:1", "rest", "A:2", "B:2"),
            walk(listOf(a, b))
        )
    }

    @Test
    fun `superset handles uneven working-set counts`() {
        val a = withWarmups("A", "A1", 0, warmups = 1, working = 4)
        val b = withWarmups("B", "A2", 1, warmups = 0, working = 2)
        assertEquals(
            listOf("A:W1", "rest", "A:1", "B:1", "rest", "A:2", "B:2", "rest", "A:3", "rest", "A:4"),
            walk(listOf(a, b))
        )
    }

    @Test
    fun `superset handles three partners with warm-ups and uneven sets`() {
        val a = withWarmups("A", "A1", 0, warmups = 2, working = 2)
        val b = withWarmups("B", "A2", 1, warmups = 1, working = 3)
        val c = withWarmups("C", "A3", 2, warmups = 0, working = 2)
        assertEquals(
            listOf("A:W1", "A:W2", "B:W1", "rest", "A:1", "B:1", "C:1", "rest", "A:2", "B:2", "C:2", "rest", "B:3"),
            walk(listOf(a, b, c))
        )
    }

    @Test
    fun `superset never points past an earlier unlogged warm-up in a partner`() {
        val a = withWarmups("A", "A1", 0, warmups = 0, working = 2)
        val b = withWarmups("B", "A2", 1, warmups = 1, working = 2)
        val session = session(a.copy(sets = a.sets.mapIndexed { i, s -> if (i == 0) s.copy(done = true) else s }), b)
        assertEquals("B:W1", RestPolicy.nextSet(session, "A", "A:1")?.set?.id)
        assertTrue(RestPolicy.shouldRestAfter(session, "A", "A:1"))
    }

    private fun withWarmups(id: String, group: String, position: Int, warmups: Int, working: Int): WorkoutExercise {
        val flags = List(warmups) { true } + List(working) { false }
        val sets = flags.mapIndexed { i, warm ->
            val label = if (warm) "W${i + 1}" else "${i - warmups + 1}"
            WorkoutSet(id = "$id:$label", position = i, done = false, warmup = warm)
        }
        val prescriptions = flags.map { warm -> SetPrescription(if (warm) 5 else 8, if (warm) 5 else 10, warmup = warm) }
        return WorkoutExercise(id = id, name = id, position = position, sequenceGroup = group, prescription = prescriptions, sets = sets)
    }

    private fun walk(initial: List<WorkoutExercise>): List<String> {
        var exercises = initial
        val out = mutableListOf<String>()
        var currentEx = exercises[0]
        var currentSet = currentEx.sets[0]
        repeat(40) {
            exercises = exercises.map { ex ->
                if (ex.id != currentEx.id) ex
                else ex.copy(sets = ex.sets.map { s -> if (s.id == currentSet.id) s.copy(done = true) else s })
            }
            out += currentSet.id
            val currentSession = WorkoutSession(exercises = exercises)
            val next = RestPolicy.nextSet(currentSession, currentEx.id, currentSet.id) ?: return out
            if (RestPolicy.shouldRestAfter(currentSession, currentEx.id, currentSet.id)) out += "rest"
            currentEx = next.exercise
            currentSet = next.set
        }
        return out
    }

    private fun session(vararg exercises: WorkoutExercise) = WorkoutSession(exercises = exercises.toList())

    private fun exercise(
        id: String,
        sequenceGroup: String,
        sets: List<WorkoutSet>,
        prescriptions: List<SetPrescription> = sets.map { SetPrescription(8, 10) }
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
