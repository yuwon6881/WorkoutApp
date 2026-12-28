package com.workoutapp.wear.data

import com.google.gson.GsonBuilder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNull
import org.junit.Test

class SyncMergePolicyTest {
    private val gson = GsonBuilder().serializeNulls().create()

    @Test
    fun `a newer revision that changed another set can be rebased`() {
        val baseline = session()
        val remote = baseline.copy(
            revision = 5,
            exercises = listOf(baseline.exercises.single().copy(
                sets = listOf(baseline.exercises.single().sets[0], baseline.exercises.single().sets[1].copy(reps = 12))
            ))
        )

        val merged = SyncMergePolicy.rebaseSet(setOperation(baseline), remote)

        assertNotNull(merged)
        assertEquals(65.0, merged!!["weightKg"].asDouble, 0.001)
        assertEquals(9, merged["reps"].asInt)
    }

    @Test
    fun `a revision-only bump with identical sets can be rebased`() {
        val baseline = session()
        val remote = baseline.copy(revision = 5)

        val merged = SyncMergePolicy.rebaseSet(setOperation(baseline), remote)

        assertNotNull(merged)
        // rebaseSet preserves the queued request; WorkoutSyncCoordinator assigns the remote revision.
        assertEquals(4, merged!!["revision"].asInt)
        assertEquals(65.0, merged["weightKg"].asDouble, 0.001)
        assertEquals(9, merged["reps"].asInt)
    }

    @Test
    fun `logging a set outranks a suggestion the phone re-aimed, but not a set the phone logged`() {
        val baseline = session()
        val changedSet = baseline.exercises.single().sets[0].copy(reps = 11)
        val remote = baseline.copy(revision = 5, exercises = listOf(
            baseline.exercises.single().copy(sets = listOf(changedSet, baseline.exercises.single().sets[1]))
        ))

        assertNotNull(SyncMergePolicy.rebaseSet(setOperation(baseline), remote))

        val loggedOnPhone = baseline.copy(revision = 5, exercises = listOf(
            baseline.exercises.single().copy(sets = listOf(changedSet.copy(done = true), baseline.exercises.single().sets[1]))
        ))
        assertNull(SyncMergePolicy.rebaseSet(setOperation(baseline), loggedOnPhone))
        assertFalse(SyncMergePolicy.alreadySettled(setOperation(baseline), loggedOnPhone))

        val draftOp = setOperation(baseline).copy(
            requestJson = """{"revision":4,"mutationId":"draft-1","weightKg":70.0,"reps":8,"durationSeconds":null,"rpe":null,"rir":null,"done":false}"""
        )
        assertNotNull(SyncMergePolicy.rebaseSet(draftOp, remote))
        assertTrue(SyncMergePolicy.alreadySettled(draftOp, loggedOnPhone))
    }

    @Test
    fun `an edit the phone already made, or whose rest is gone, has nothing left to send`() {
        val baseline = session()
        val sameSet = baseline.exercises.single().sets[0].copy(weightKg = 65.0, reps = 9, rpe = 8.0, rir = "2", done = true)
        val sameLog = baseline.copy(revision = 5, exercises = listOf(
            baseline.exercises.single().copy(sets = listOf(sameSet, baseline.exercises.single().sets[1]))
        ))
        assertTrue(SyncMergePolicy.alreadySettled(setOperation(baseline), sameLog))

        val pause = setOperation(baseline).copy(type = "pause", setId = null)
        assertTrue(SyncMergePolicy.alreadySettled(pause, baseline.copy(revision = 5, pausedAt = "2026-09-25T10:00:00Z")))
        assertFalse(SyncMergePolicy.alreadySettled(pause, baseline.copy(revision = 5)))

        val rest = pause.copy(type = "rest")
        val phoneRest = SessionRest(generation = "gen-phone", status = "running", deadlineUtc = "2026-09-25T10:02:00Z")
        assertTrue(SyncMergePolicy.alreadySettled(rest, baseline.copy(revision = 5, rest = phoneRest)))
        assertFalse(SyncMergePolicy.alreadySettled(rest, baseline.copy(revision = 5)))
    }

    @Test
    fun `finish can follow the watch outbox but external session edits need review`() {
        val baseline = session()
        val operation = PendingOperation(
            sequence = 3,
            id = "finish-id",
            type = "finish",
            sessionId = baseline.id,
            revision = baseline.revision,
            requestJson = """{"revision":4,"mutationId":"finish-id","finishedAt":"2026-09-25T10:00:00Z"}""",
            baselineJson = gson.toJson(baseline),
            createdAt = "2026-09-25T10:00:00Z",
            attempted = true
        )

        assertNotNull(SyncMergePolicy.rebaseFinish(operation, baseline.copy(revision = 5)))
        assertNull(SyncMergePolicy.rebaseFinish(operation, baseline.copy(revision = 5, pausedAt = "2026-09-25T10:01:00Z")))
        fun firstSet(change: (WorkoutSet) -> WorkoutSet) = baseline.copy(
            revision = 5,
            exercises = listOf(baseline.exercises.single().copy(
                sets = listOf(change(baseline.exercises.single().sets[0]), baseline.exercises.single().sets[1])
            ))
        )
        // A set logged on the phone belongs in the finished workout, so the lifter decides.
        assertNull(SyncMergePolicy.rebaseFinish(operation, firstSet { it.copy(reps = 7, done = true) }))
        // A suggestion the phone re-aimed on a set nobody logged is left out of history either way.
        assertNotNull(SyncMergePolicy.rebaseFinish(operation, firstSet { it.copy(reps = 7, weightKg = 62.5) }))
    }

    @Test
    fun `a set whose exercise was swapped is recognised, while a moved exercise is not`() {
        val baseline = session()
        val bench = baseline.exercises.single()
        val swapped = baseline.copy(revision = 5, exercises = listOf(bench.copy(name = "Machine chest press")))
        assertTrue(SyncMergePolicy.exerciseSwapped(setOperation(baseline), swapped))
        assertFalse(SyncMergePolicy.exerciseSwapped(setOperation(baseline), baseline.copy(revision = 5, exercises = listOf(bench.copy(position = 3)))))
    }

    @Test
    fun `a rest change is judged against the rest it names, not an older baseline copy`() {
        // Adopting the server's workout behind a queued set left the baseline holding the previous rest.
        val previous = SessionRest(generation = "gen-previous", status = "running", deadlineUtc = "2026-09-25T10:02:00Z")
        val baseline = session().copy(rest = previous)
        val rest = setOperation(baseline).copy(
            type = "rest",
            setId = null,
            requestJson = """{"revision":4,"mutationId":"rest-id","action":"extend","seconds":30,"generation":"gen-ext","expectedGeneration":"gen-set"}"""
        )
        val startedBySet = baseline.copy(revision = 5, rest = previous.copy(generation = "gen-set"))
        assertFalse(SyncMergePolicy.alreadySettled(rest, startedBySet))
        assertNotNull(SyncMergePolicy.rebaseRest(rest, startedBySet))

        val replacedOnPhone = baseline.copy(revision = 6, rest = previous.copy(generation = "gen-phone"))
        assertTrue(SyncMergePolicy.alreadySettled(rest, replacedOnPhone))
        assertNull(SyncMergePolicy.rebaseRest(rest, replacedOnPhone))
    }

    @Test
    fun `a set ends the rest it was logged in, never one started elsewhere since`() {
        val mine = SessionRest(generation = "gen-watch", status = "running", deadlineUtc = "2026-09-25T10:02:00Z")
        val baseline = session().copy(rest = mine)
        fun lastSet(expected: String) = setOperation(baseline).let { it.copy(requestJson = it.requestJson.dropLast(1) +
            ""","rest":{"action":"skip","generation":"x","expectedGeneration":"$expected"}}""") }

        val same = SyncMergePolicy.rebaseSet(lastSet("gen-watch"), baseline.copy(revision = 5))!!
        assertEquals("skip", same["rest"].asJsonObject["action"].asString)
        val replaced = SyncMergePolicy.rebaseSet(lastSet("gen-watch"), baseline.copy(revision = 5, rest = mine.copy(generation = "gen-phone")))!!
        assertFalse(replaced.has("rest"))
        assertEquals(9, replaced["reps"].asInt)
    }

    @Test
    fun `the next change to a rest follows the name the server gave it`() {
        val baseline = session()
        val server = baseline.copy(rest = SessionRest(generation = "gen-server", status = "paused", pausedRemainingMs = 40_000))
        val plainSet = setOperation(baseline).copy(sequence = 2)
        val skip = plainSet.copy(sequence = 3, type = "rest", setId = null, requestJson = """{"action":"skip","expectedGeneration":"gen-old"}""")

        // A set that only carries values stands between them and changes nothing about the rest.
        val (operation, request) = SyncMergePolicy.renamedRest(server, listOf(skip, plainSet))!!
        assertEquals(3L, operation.sequence)
        assertEquals("gen-server", request["expectedGeneration"].asString)

        val startsOwn = plainSet.copy(requestJson = plainSet.requestJson.dropLast(1) + ""","rest":{"action":"start","seconds":90}}""")
        assertNull(SyncMergePolicy.renamedRest(server, listOf(startsOwn, skip)))
        assertNull(SyncMergePolicy.renamedRest(server, listOf(plainSet.copy(type = "resume", setId = null), skip)))
    }

    @Test
    fun `a finish is not held for review over a pause written with other digits`() {
        val baseline = session().copy(pausedAt = "2026-09-25T10:05:00.120Z")
        val finish = setOperation(baseline).copy(type = "finish", setId = null, requestJson = """{"finishedAt":"2026-09-25T10:10:00Z"}""")
        assertNotNull(SyncMergePolicy.rebaseFinish(finish, baseline.copy(revision = 6, pausedAt = "2026-09-25T10:05:00.12Z")))
        assertNull(SyncMergePolicy.rebaseFinish(finish, baseline.copy(revision = 6, pausedAt = "2026-09-25T10:06:00Z")))
    }

    @Test
    fun `pause replay rebases only while server pause state still matches its baseline`() {
        val baseline = session()
        val operation = PendingOperation(
            sequence = 2,
            id = "pause-id",
            type = "pause",
            sessionId = baseline.id,
            revision = baseline.revision,
            requestJson = """{"revision":4,"mutationId":"pause-id","occurredAt":"2026-09-25T10:00:00Z"}""",
            baselineJson = gson.toJson(baseline),
            createdAt = "2026-09-25T10:00:00Z",
            attempted = true
        )

        assertNotNull(SyncMergePolicy.rebaseTiming(operation, baseline.copy(revision = 5)))
        assertNull(SyncMergePolicy.rebaseTiming(operation, baseline.copy(revision = 5, pausedAt = "2026-09-25T10:01:00Z")))
    }

    @Test
    fun `a rest change rebases over unrelated edits but not over a rest that changed`() {
        val running = SessionRest(generation = "gen-a", status = "running", deadlineUtc = "2026-09-25T10:02:00Z")
        val baseline = session().copy(rest = running)
        val operation = PendingOperation(
            sequence = 4,
            id = "rest-id",
            type = "rest",
            sessionId = baseline.id,
            revision = baseline.revision,
            requestJson = """{"revision":4,"mutationId":"rest-id","action":"extend","seconds":30,"generation":"gen-b"}""",
            baselineJson = gson.toJson(baseline),
            createdAt = "2026-09-25T10:00:00Z",
            attempted = true
        )

        val rebased = SyncMergePolicy.rebaseRest(operation, baseline.copy(revision = 5))
        assertNotNull(rebased)
        assertEquals("gen-a", rebased!!["expectedGeneration"].asString)
        assertNull(SyncMergePolicy.rebaseRest(operation, baseline.copy(revision = 5, rest = running.copy(generation = "gen-phone"))))
        assertNull(SyncMergePolicy.rebaseRest(operation, baseline.copy(revision = 5, active = false)))
    }

    @Test
    fun `a rest mutation queued right after a set carries the new rest generation for server chaining`() {
        val startedRest = SessionRest(generation = "gen-from-set", status = "running", deadlineUtc = "2026-09-25T10:02:30Z", durationMs = 150_000L)
        val afterSetBaseline = session().copy(rest = startedRest)
        val extendOp = PendingOperation(
            sequence = 2,
            id = "extend-id",
            type = "rest",
            sessionId = afterSetBaseline.id,
            revision = 4,
            requestJson = """{"revision":4,"mutationId":"extend-id","action":"extend","seconds":30,"generation":"gen-ext","expectedGeneration":"gen-from-set"}""",
            baselineJson = gson.toJson(afterSetBaseline),
            createdAt = "2026-09-25T10:00:05Z",
            attempted = false
        )
        // After the preceding set synced on the server, server revision advanced to 5 with rest.generation = "gen-from-set".
        val serverAfterSet = session().copy(revision = 5, rest = startedRest)
        val rebased = SyncMergePolicy.rebaseRest(extendOp, serverAfterSet)
        assertNotNull(rebased)
        assertEquals("gen-from-set", rebased!!["expectedGeneration"].asString)
    }

    @Test
    fun `a server rest reads as a deadline, a paused remainder, or nothing once it ended`() {
        val now = java.time.Instant.parse("2026-09-25T10:00:00Z").toEpochMilli()
        val running = SessionRest(generation = "gen-a", status = "running", deadlineUtc = "2026-09-25T10:01:30Z", durationMs = 90_000L)
        assertEquals(RestSyncState(now + 90_000L, "gen-a", null, 90_000L), RestSync.fromServer(running, now))
        assertEquals(RestSyncState(), RestSync.fromServer(running.copy(deadlineUtc = "2026-09-25T09:59:00Z"), now))
        assertEquals(RestSyncState(null, "gen-p", 40_000L, null), RestSync.fromServer(SessionRest(generation = "gen-p", status = "paused", pausedRemainingMs = 40_000L), now))
        assertEquals(RestSyncState(), RestSync.fromServer(SessionRest(generation = null, status = "idle"), now))
        assertEquals(RestSyncState(), RestSync.fromServer(null, now))
    }

    private fun setOperation(baseline: WorkoutSession) = PendingOperation(
        sequence = 1,
        id = "set-id",
        type = "set",
        sessionId = baseline.id,
        setId = "set-1",
        revision = baseline.revision,
        requestJson = """{"revision":4,"mutationId":"set-id","weightKg":65,"reps":9,"rpe":8,"rir":"2","done":true,"warmup":false,"resistanceMode":"external"}""",
        baselineJson = gson.toJson(baseline),
        createdAt = "2026-09-25T09:59:00Z",
        attempted = true
    )

    private fun session(): WorkoutSession {
        val exercise = WorkoutExercise(
            id = "exercise-1",
            name = "Bench press",
            position = 0,
            prescription = listOf(SetPrescription(8, 10), SetPrescription(8, 10)),
            sets = listOf(
                WorkoutSet(id = "set-1", position = 0, weightKg = 60.0, reps = 8),
                WorkoutSet(id = "set-2", position = 1, weightKg = 40.0, reps = 10)
            )
        )
        return WorkoutSession(id = "workout-1", revision = 4, exercises = listOf(exercise))
    }
}
