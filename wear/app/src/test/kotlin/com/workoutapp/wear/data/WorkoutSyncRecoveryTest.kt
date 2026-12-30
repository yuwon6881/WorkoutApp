package com.workoutapp.wear.data

import android.content.Context
import com.google.gson.GsonBuilder
import com.google.gson.JsonParser
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.IOException
import kotlin.coroutines.cancellation.CancellationException

/** Each case is a way the queue used to wedge, loop, or overwrite watch-only state. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkoutSyncRecoveryTest {
    private lateinit var context: Context
    private lateinit var store: WorkoutStore
    private val gson = GsonBuilder().serializeNulls().create()

    @Before
    fun setUp() {
        context = RuntimeEnvironment.getApplication()
        context.deleteDatabase("workout-wear.db")
        context.getSharedPreferences("workout-wear-notices", Context.MODE_PRIVATE).edit().clear().commit()
        store = WorkoutStore(context)
    }

    @After
    fun tearDown() {
        store.close()
        context.deleteDatabase("workout-wear.db")
    }

    @Test
    fun `a refusal that is not a revision race goes to review instead of resending forever`() = runBlocking {
        val server = session(revision = 4)
        store.enqueue(snapshot(server), pause("pause-1", server))
        // The server keeps refusing at the same revision, as it does for an out-of-order timestamp.
        val gateway = ScriptedGateway(server) { throw ApiFailure(409, "Workout timing changes must be applied in order.") }

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertTrue(outcome.conflict)
        assertEquals(1, gateway.sends)
        assertEquals("pause-1", store.readSnapshot()?.conflictOperationId)
    }

    @Test
    fun `revision-only bumps rebase the queued request and coordinator assigns the remote revision`() = runBlocking {
        val baseline = session(revision = 4)
        val remote = baseline.copy(revision = 5)
        store.enqueue(snapshot(baseline), setOperation("revision-only", baseline, "s1"))
        var gatewaySends = 0
        val gateway = ScriptedGateway(remote) { operation ->
            if (gatewaySends++ == 0) throw ApiFailure(409, "revision changed")
            val request = JsonParser.parseString(operation.requestJson).asJsonObject
            assertEquals(5, operation.revision)
            assertEquals(5, request["revision"].asInt)
            remote.copy(revision = 6)
        }

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(outcome.pending)
        assertFalse(outcome.conflict)
        assertTrue(store.pendingOperations().isEmpty())
        assertEquals(2, gateway.sends)
    }

    @Test
    fun `timeout after server acceptance keeps the mutation id for duplicate-safe replay`() = runBlocking {
        val baseline = session(revision = 4)
        store.enqueue(snapshot(baseline), setOperation("accepted-timeout", baseline, "s1"))
        var remote = baseline
        val accepted = mutableSetOf<String>()
        val gateway = ScriptedGateway(baseline) { operation ->
            if (operation.id !in accepted) {
                accepted.add(operation.id)
                val request = JsonParser.parseString(operation.requestJson).asJsonObject
                remote = remote.copy(
                    revision = remote.revision + 1,
                    exercises = remote.exercises.map { exercise -> exercise.copy(sets = exercise.sets.map { set ->
                        if (set.id == operation.setId) set.copy(reps = request["reps"].asInt, done = true) else set
                    }) }
                )
                throw IOException("response timed out after acceptance")
            }
            remote
        }
        val coordinator = WorkoutSyncCoordinator(context, store, gateway)

        val timedOut = coordinator.syncPending()
        assertTrue(timedOut.pending)
        assertEquals("accepted-timeout", store.pendingOperations().single().id)

        val replayed = coordinator.syncPending()

        assertFalse(replayed.pending)
        assertTrue(store.pendingOperations().isEmpty())
        assertEquals(listOf("accepted-timeout", "accepted-timeout"), gateway.sentIds)
        assertEquals(1, accepted.size)
        assertEquals(8, store.readSnapshot()?.session?.exercises?.single()?.sets?.first()?.reps)
    }

    @Test
    fun `cancellation leaves the ordered outbox operation available for retry`() = runBlocking {
        val baseline = session(revision = 4)
        store.enqueue(snapshot(baseline), setOperation("cancelled", baseline, "s1"))
        val gateway = ScriptedGateway(baseline) { throw CancellationException("worker stopped") }

        val failure = runCatching { WorkoutSyncCoordinator(context, store, gateway).syncPending() }.exceptionOrNull()

        assertTrue(failure is CancellationException)
        assertEquals("cancelled", store.pendingOperations().single().id)
        assertTrue(store.pendingOperations().single().attempted)
    }

    @Test
    fun `authentication expiry and repeated transient failures retain the queue head`() = runBlocking {
        val baseline = session(revision = 4)
        store.enqueue(snapshot(baseline), setOperation("auth-expired", baseline, "s1"))
        val expiredGateway = ScriptedGateway(baseline) { throw ApiFailure(401, "Sign in again.") }

        val expired = WorkoutSyncCoordinator(context, store, expiredGateway).syncPending()

        assertTrue(expired.sessionExpired)
        assertTrue(expired.pending)
        assertEquals("auth-expired", store.pendingOperations().single().id)

        val transientGateway = ScriptedGateway(baseline) { throw ApiFailure(503, "temporarily unavailable") }
        repeat(3) {
            val retry = WorkoutSyncCoordinator(context, store, transientGateway).syncPending()
            assertTrue(retry.pending)
            assertEquals("auth-expired", store.pendingOperations().single().id)
        }
        assertEquals(3, transientGateway.sends)
    }

    @Test
    fun `finish conflicts after a remote resume rather than discarding the timing change`() = runBlocking {
        val pausedBaseline = session(revision = 4).copy(pausedAt = "2026-09-25T10:00:00Z", pausedSeconds = 0)
        val resumedRemote = pausedBaseline.copy(revision = 5, pausedAt = null, pausedSeconds = 60)
        store.enqueue(snapshot(pausedBaseline).copy(pendingFinish = true), finishOperation(pausedBaseline))
        val gateway = ScriptedGateway(resumedRemote) { throw ApiFailure(409, "Workout changed") }

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertTrue(outcome.conflict)
        assertTrue(outcome.pending)
        assertEquals("finish-while-paused", store.readSnapshot()?.conflictOperationId)
        assertEquals(1, gateway.sends)
    }

    @Test
    fun `a workout closed on the phone releases its queued edits and explains why`() = runBlocking {
        val server = session(revision = 4)
        store.enqueue(snapshot(server), setOperation("set-1", server, "s1"))
        store.enqueue(snapshot(server), setOperation("set-2", server, "s2"))
        val gateway = ScriptedGateway(server, lookupFailure = ApiFailure(404, "This workout is no longer active in WorkoutApp.")) {
            throw ApiFailure(409, "This workout is already saved to your history.")
        }

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(outcome.pending)
        assertTrue(store.pendingOperations().isEmpty())
        assertNull(store.readSnapshot())
        assertTrue(store.notice.value!!.contains("2 changes"))
        // The dropped values stay readable so the sets can be entered again on the phone.
        assertTrue(store.notice.value!!.contains("Not saved: Bench press 60 kg × 8; Bench press 60 kg × 8"))
    }

    @Test
    fun `several refused edits are each explained with their values`() = runBlocking {
        val server = session(revision = 4)
        store.enqueue(snapshot(server), setOperation("bad-1", server, "s1"))
        store.enqueue(snapshot(server), setOperation("bad-2", server, "s2"))
        val gateway = ScriptedGateway(server) { operation ->
            throw ApiFailure(422, if (operation.id == "bad-1") "Reps are invalid." else "Load is invalid.")
        }

        WorkoutSyncCoordinator(context, store, gateway).syncPending()

        val notice = store.notice.value!!
        assertTrue(notice.contains("Reps are invalid. Not saved: Bench press 60 kg × 8."))
        assertTrue(notice.contains("Load is invalid. Not saved: Bench press 60 kg × 8."))
    }

    @Test
    fun `an edit WorkoutApp refuses is dropped so the edits behind it still sync`() = runBlocking {
        val server = session(revision = 4)
        store.enqueue(snapshot(server), setOperation("bad", server, "s1"))
        store.enqueue(snapshot(server), setOperation("good", server, "s2"))
        val gateway = ScriptedGateway(server) { operation ->
            if (operation.id == "bad") throw ApiFailure(400, "Reps are invalid.")
            server.copy(revision = 5)
        }

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(outcome.pending)
        assertTrue(store.pendingOperations().isEmpty())
        assertEquals(listOf("bad", "good"), gateway.sentIds)
        assertEquals("Reps are invalid. Not saved: Bench press 60 kg × 8.", store.notice.value)
    }

    @Test
    fun `a set removed on the phone is released rather than sent to review`() = runBlocking {
        val server = session(revision = 4)
        store.enqueue(snapshot(server), setOperation("gone", server, "s2"))
        val withoutSet = server.copy(revision = 5, exercises = server.exercises.map { it.copy(sets = it.sets.take(1)) })
        val gateway = ScriptedGateway(withoutSet) { throw ApiFailure(404, "That set no longer exists.") }

        WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertTrue(store.pendingOperations().isEmpty())
        assertNull(store.readSnapshot()?.conflictOperationId)
        assertEquals(1, store.readSnapshot()?.session?.exercises?.single()?.sets?.size)
    }

    @Test
    fun `a rest started while a sync was in flight survives the acknowledgement`() = runBlocking {
        val server = session(revision = 4)
        store.enqueue(snapshot(server), setOperation("set-1", server, "s1"))
        val gateway = ScriptedGateway(server) {
            // The lifter starts a rest and moves on while the request is on the wire.
            store.update { current, _ -> current?.copy(restEndsAtEpochMs = 123_456L, restGeneration = "rest-9", activeExerciseId = "other") }
            server.copy(revision = 5)
        }

        WorkoutSyncCoordinator(context, store, gateway).syncPending()

        val after = store.readSnapshot()!!
        assertEquals(123_456L, after.restEndsAtEpochMs)
        assertEquals("rest-9", after.restGeneration)
        assertEquals("other", after.activeExerciseId)
        assertEquals(5, after.session.revision)
    }

    @Test
    fun `projection shows queued edits over the server copy and honours explicit clears`() {
        val server = session(revision = 4).let { base ->
            base.copy(exercises = base.exercises.map { exercise ->
                exercise.copy(sets = exercise.sets.map { it.copy(rpe = 9.0, rir = "1") })
            })
        }
        val clearing = setOperation("five-plus", server, "s1").copy(
            requestJson = """{"revision":4,"mutationId":"five-plus","reps":10,"rpe":null,"rir":"5+","done":true}"""
        )

        val projected = SessionProjection.project(server, listOf(clearing)).exercises.single().sets.first()

        assertTrue(projected.done)
        assertNull(projected.rpe)
        assertEquals("5+", projected.rir)
    }

    @Test
    fun `after logging a superset set the watch moves to the partner, not back to the first exercise`() {
        val a1 = WorkoutExercise(id = "a1", name = "Curl", position = 0, sequenceGroup = "A1",
            sets = listOf(WorkoutSet(id = "a1-1", position = 0, done = true), WorkoutSet(id = "a1-2", position = 1)))
        val a2 = WorkoutExercise(id = "a2", name = "Pushdown", position = 1, sequenceGroup = "A2",
            sets = listOf(WorkoutSet(id = "a2-1", position = 0), WorkoutSet(id = "a2-2", position = 1)))
        val workout = WorkoutSession(id = "w", exercises = listOf(a1, a2))

        assertEquals("a2", RestPolicy.nextExerciseId(workout, "a1", "a1-1"))
        assertFalse(RestPolicy.shouldRestAfter(workout, "a1", "a1-1"))
    }

    @Test
    fun `the phone's last set, brought by the answer to an edit made here, moves the watch on`() = runBlocking {
        fun row(id: String, sets: Int) = WorkoutExercise(id = id, name = id, sets = List(sets) { WorkoutSet(id = "$id-${it + 1}", position = it) })
        val before = session(revision = 4).copy(exercises = listOf(row("bench", 1), row("curl", 2)))
        val phoneLogged = before.copy(revision = 5).withSet("bench-1") { it.copy(done = true, reps = 8, weightKg = 80.0) }
        store.enqueue(
            snapshot(before).copy(activeExerciseId = "bench"),
            pause("typed", before).copy(type = "set", setId = "curl-2", requestJson = """{"revision":4,"mutationId":"typed","weightKg":20,"reps":9,"done":false}""")
        )

        WorkoutSyncCoordinator(context, store, RevisionGateway(phoneLogged)).syncPending()

        assertTrue(store.pendingOperations().isEmpty())
        assertEquals("curl", store.readSnapshot()?.activeExerciseId)
    }

    @Test
    fun `the store publishes every write to observers`() {
        val server = session(revision = 4)
        store.enqueue(snapshot(server), setOperation("set-1", server, "s1"))
        assertEquals(1, store.state.value.pending.size)
        assertNotNull(store.state.value.snapshot)

        store.clearAll()

        assertTrue(store.state.value.pending.isEmpty())
        assertNull(store.state.value.snapshot)
    }

    @Test
    fun `committed finish clears local work before provider dispatch and a dispatch failure cannot replay finish`() = runBlocking {
        val baseline = session(revision = 4)
        store.enqueue(snapshot(baseline).copy(pendingFinish = true), finishOperation(baseline))
        val sender = ScriptedGateway(baseline) {
            baseline.copy(active = false, finishedAt = "2026-09-25T10:10:00Z", prCount = 1)
        }
        var passes = 0
        val gateway = object : WorkoutGateway by sender {
            override suspend fun flushPendingIntegration() {
                passes++
                assertNull(store.state.value.snapshot)
                assertTrue(store.state.value.pending.isEmpty())
                throw IOException("Provider unavailable")
            }
        }
        val coordinator = WorkoutSyncCoordinator(context, store, gateway)
        assertTrue(coordinator.syncPending().finished)
        assertFalse(coordinator.syncPending().pending)
        assertEquals(1, sender.sends)
        assertEquals(1, passes)
        assertEquals("Workout saved. 1 personal best!", store.notice.value)
    }

    @Test
    fun `committed finish posts saved and PR notice for planned workouts too`() = runBlocking {
        val baseline = session(revision = 4).copy(templateId = "template-1")
        store.enqueue(snapshot(baseline).copy(pendingFinish = true), finishOperation(baseline))
        val gateway = ScriptedGateway(baseline) {
            baseline.copy(active = false, finishedAt = "2026-09-25T10:10:00Z", prCount = 2)
        }
        assertTrue(WorkoutSyncCoordinator(context, store, gateway).syncPending().finished)
        assertEquals("Workout saved. 2 personal bests!", store.notice.value)

        store.clearNotice()
        val noPr = session(revision = 5).copy(templateId = "template-1")
        store.enqueue(snapshot(noPr).copy(pendingFinish = true), finishOperation(noPr))
        val noPrGateway = ScriptedGateway(noPr) {
            noPr.copy(active = false, finishedAt = "2026-09-25T10:20:00Z", prCount = 0)
        }
        assertTrue(WorkoutSyncCoordinator(context, store, noPrGateway).syncPending().finished)
        assertEquals("Workout saved.", store.notice.value)
    }

    @Test
    fun `adopting phone changes pauses and resumes watch set timers and prunes logged sets`() {
        val running = SetTimerSnapshot(startedAt = 10_000L, targetSeconds = 60)
        val local = snapshot(session(revision = 4)).copy(setTimers = mapOf("s1" to running, "s2" to running))

        val phonePaused = session(revision = 5).copy(
            pausedAt = "1970-01-01T00:00:25Z",
            exercises = listOf(session(revision = 5).exercises.single().copy(
                sets = listOf(WorkoutSet(id = "s1", position = 0, done = true), WorkoutSet(id = "s2", position = 1, done = false))
            ))
        )
        val afterPause = reconcileAdoptedTimers(local, phonePaused, nowMs = 30_000L)
        assertFalse("s1" in afterPause)
        assertEquals(25_000L, afterPause["s2"]?.pausedAt)

        val localPaused = local.copy(session = phonePaused, setTimers = afterPause)
        val phoneResumed = phonePaused.copy(revision = 6, pausedAt = null)
        val afterResume = reconcileAdoptedTimers(localPaused, phoneResumed, nowMs = 55_000L)
        assertNull(afterResume["s2"]?.pausedAt)
        assertEquals(40_000L, afterResume["s2"]?.startedAt)
    }

    @Test
    fun `a time the phone corrected replaces the one the watch timer stopped at`() {
        val held = session(revision = 4).withSet("s1") { it.copy(durationSeconds = 40) }.withSet("s2") { it.copy(durationSeconds = 40) }
        val stopped = SetTimerSnapshot(stoppedSeconds = 40)
        val local = snapshot(held).copy(setTimers = mapOf("s1" to stopped, "s2" to stopped))
        val phone = held.withSet("s1") { it.copy(durationSeconds = 55) }.copy(revision = 5)
        assertEquals(setOf("s2"), reconcileAdoptedTimers(local, phone, nowMs = 30_000L).keys)

        val running = local.copy(setTimers = mapOf("s1" to SetTimerSnapshot(startedAt = 10_000L)))
        assertEquals("A hold under way is not cut short", setOf("s1"), reconcileAdoptedTimers(running, phone, nowMs = 30_000L).keys)
    }

    @Test
    fun `a set the phone already logged with the same values settles and the edits behind it sync`() = runBlocking {
        val server = session(revision = 4)
        store.enqueue(snapshot(server), setOperation("same", server, "s1"))
        store.enqueue(snapshot(server), setOperation("next", server, "s2"))
        val remote = server.withSet("s1") { it.copy(weightKg = 60.0, reps = 8, rpe = 8.0, rir = "2", done = true) }.copy(revision = 5)
        val gateway = RevisionGateway(remote)

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(outcome.conflict)
        assertFalse(outcome.pending)
        assertTrue(store.pendingOperations().isEmpty())
        // Settled silently: sent once, refused as stale, and never sent again.
        assertEquals(1, gateway.sentIds.count { it == "same" })
        assertNull(store.notice.value)
        val sets = store.readSnapshot()!!.session.exercises.single().sets
        assertTrue(sets.all { it.done })
        assertEquals(6, store.readSnapshot()!!.session.revision)
    }

    @Test
    fun `a set logged with different values on the phone still goes to review`() = runBlocking {
        val server = session(revision = 4)
        store.enqueue(snapshot(server), setOperation("mine", server, "s1"))
        val remote = server.withSet("s1") { it.copy(weightKg = 60.0, reps = 6, rpe = 8.0, rir = "2", done = true) }.copy(revision = 5)

        val outcome = WorkoutSyncCoordinator(context, store, RevisionGateway(remote)).syncPending()

        assertTrue(outcome.conflict)
        assertEquals("mine", store.readSnapshot()?.conflictOperationId)
        assertEquals(1, store.pendingOperations().size)
    }

    @Test
    fun `logging a set the phone only re-aimed sends the watch values without a review`() = runBlocking {
        val server = session(revision = 4)
        store.enqueue(snapshot(server), setOperation("logged", server, "s1"))
        val gateway = RevisionGateway(server.withSet("s1") { it.copy(weightKg = 62.5, reps = 7) }.copy(revision = 5))

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(outcome.conflict)
        assertTrue(store.pendingOperations().isEmpty())
        val saved = gateway.remote.exercises.single().sets.first()
        assertTrue(saved.done)
        assertEquals(60.0, saved.weightKg!!, 0.001)
        assertEquals(8, saved.reps)
    }

    @Test
    fun `a set is never saved against the exercise that replaced its own`() = runBlocking {
        val server = session(revision = 4)
        store.enqueue(snapshot(server), setOperation("bench", server, "s1"))
        // A swap keeps the exercise and set ids, so only the name says the movement is another one.
        val swapped = server.copy(revision = 5, exercises = server.exercises.map { it.copy(name = "Cable fly") })
        val gateway = RevisionGateway(swapped)

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(outcome.conflict)
        assertTrue(store.pendingOperations().isEmpty())
        assertFalse(gateway.remote.exercises.single().sets.first().done)
        val shown = store.readSnapshot()!!.session.exercises.single()
        assertEquals("Cable fly", shown.name)
        assertFalse(shown.sets.first().done)
        assertTrue(store.notice.value!!.contains("Not saved: Bench press 60 kg × 8"))
    }

    @Test
    fun `a pause the phone already made settles and shows the phone's pause`() = runBlocking {
        val server = session(revision = 4)
        store.enqueue(snapshot(server).copy(session = server.copy(pausedAt = "2026-09-25T10:00:00Z")), pause("pause-1", server))
        val gateway = RevisionGateway(server.copy(revision = 5, pausedAt = "2026-09-25T09:59:58Z"))

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(outcome.conflict)
        assertTrue(store.pendingOperations().isEmpty())
        assertEquals("2026-09-25T09:59:58Z", store.readSnapshot()?.session?.pausedAt)
    }

    @Test
    fun `a resume the phone already made settles and takes the rest the phone is running`() = runBlocking {
        val paused = session(revision = 4).copy(pausedAt = "2026-09-25T10:00:00Z")
        val deadline = System.currentTimeMillis() + 60_000
        store.enqueue(
            snapshot(paused.copy(pausedAt = null)).copy(restEndsAtEpochMs = deadline - 5_000, restGeneration = "watch-guess"),
            pause("resume-1", paused).copy(type = "resume")
        )
        val phoneRest = SessionRest(generation = "phone-rest", status = "running", deadlineUtc = java.time.Instant.ofEpochMilli(deadline).toString())
        val gateway = RevisionGateway(paused.copy(revision = 5, pausedAt = null, pausedSeconds = 12, rest = phoneRest))

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(outcome.conflict)
        assertTrue(store.pendingOperations().isEmpty())
        val shown = store.readSnapshot()!!
        assertNull(shown.session.pausedAt)
        assertEquals(12L, shown.session.pausedSeconds)
        assertEquals("phone-rest", shown.restGeneration)
        assertEquals(deadline, shown.restEndsAtEpochMs)
    }

    @Test
    fun `changing a rest the phone has replaced settles onto the phone's rest`() = runBlocking {
        val server = session(revision = 4).copy(rest = SessionRest(generation = "old", status = "running", deadlineUtc = "2026-09-25T10:02:00Z"))
        val deadline = System.currentTimeMillis() + 90_000
        store.enqueue(
            snapshot(server).copy(restEndsAtEpochMs = System.currentTimeMillis() + 5_000, restGeneration = "watch-extended"),
            pause("extend", server).copy(
                type = "rest",
                requestJson = """{"revision":4,"mutationId":"extend","action":"extend","seconds":30,"generation":"watch-extended","expectedGeneration":"old"}"""
            )
        )
        val phoneRest = SessionRest(generation = "phone-rest", status = "running", deadlineUtc = java.time.Instant.ofEpochMilli(deadline).toString())

        val outcome = WorkoutSyncCoordinator(context, store, RevisionGateway(server.copy(revision = 6, rest = phoneRest))).syncPending()

        assertFalse(outcome.conflict)
        assertTrue(store.pendingOperations().isEmpty())
        assertEquals("phone-rest", store.readSnapshot()?.restGeneration)
        assertEquals(deadline, store.readSnapshot()?.restEndsAtEpochMs)
    }

    private fun WorkoutSession.withSet(id: String, change: (WorkoutSet) -> WorkoutSet) = copy(
        exercises = exercises.map { row -> row.copy(sets = row.sets.map { if (it.id == id) change(it) else it }) }
    )

    /** Refuses a stale revision and applies a logged set, as the API does. */
    private class RevisionGateway(start: WorkoutSession) : WorkoutGateway {
        var remote = start
            private set
        val sentIds = mutableListOf<String>()

        override suspend fun startPairing(): PairingStart = error("Unused in this test")
        override suspend fun pairingStatus(pairingId: String): PairingStatus = error("Unused in this test")
        override suspend fun active(): ActiveWorkoutResponse = ActiveWorkoutResponse(session = remote)
        override suspend fun workout(sessionId: String): WorkoutSession = remote
        override suspend fun revoke() = Unit
        override suspend fun send(operation: PendingOperation): WorkoutSession {
            sentIds.add(operation.id)
            if (operation.revision != remote.revision) throw ApiFailure(409, "This workout changed. Reload it.")
            check(operation.type == "set") { "Only sets are applied here" }
            remote = SessionProjection.project(remote, listOf(operation)).copy(revision = remote.revision + 1)
            return remote
        }
    }

    private fun session(revision: Int) = WorkoutSession(
        id = "workout-1",
        revision = revision,
        exercises = listOf(WorkoutExercise(
            id = "exercise-1",
            name = "Bench press",
            prescription = listOf(SetPrescription(8, 10), SetPrescription(8, 10)),
            sets = listOf(WorkoutSet(id = "s1", position = 0), WorkoutSet(id = "s2", position = 1))
        ))
    )

    private fun snapshot(session: WorkoutSession) = WorkoutSnapshot(session, "kg", 90, activeExerciseId = "exercise-1")

    private fun setOperation(id: String, baseline: WorkoutSession, setId: String) = PendingOperation(
        sequence = 0, id = id, type = "set", sessionId = baseline.id, setId = setId, revision = baseline.revision,
        requestJson = """{"revision":${baseline.revision},"mutationId":"$id","weightKg":60,"reps":8,"rpe":8,"rir":"2","done":true}""",
        baselineJson = gson.toJson(baseline), createdAt = "2026-09-25T10:00:00Z", attempted = false
    )

    private fun pause(id: String, baseline: WorkoutSession) = PendingOperation(
        sequence = 0, id = id, type = "pause", sessionId = baseline.id, revision = baseline.revision,
        requestJson = """{"revision":${baseline.revision},"mutationId":"$id","occurredAt":"2026-09-25T10:00:00Z"}""",
        baselineJson = gson.toJson(baseline), createdAt = "2026-09-25T10:00:00Z", attempted = false
    )

    private fun finishOperation(baseline: WorkoutSession) = PendingOperation(
        sequence = 0, id = "finish-while-paused", type = "finish", sessionId = baseline.id,
        revision = baseline.revision,
        requestJson = """{"revision":${baseline.revision},"mutationId":"finish-while-paused","finishedAt":"2026-09-25T10:10:00Z"}""",
        baselineJson = gson.toJson(baseline), createdAt = "2026-09-25T10:10:00Z", attempted = false
    )

    private class ScriptedGateway(
        private val remote: WorkoutSession,
        private val lookupFailure: ApiFailure? = null,
        private val onSend: (PendingOperation) -> WorkoutSession
    ) : WorkoutGateway {
        var sends = 0
            private set
        val sentIds = mutableListOf<String>()

        override suspend fun startPairing(): PairingStart = error("Unused in this test")
        override suspend fun pairingStatus(pairingId: String): PairingStatus = error("Unused in this test")
        override suspend fun active(): ActiveWorkoutResponse = ActiveWorkoutResponse(session = remote)
        override suspend fun workout(sessionId: String): WorkoutSession = lookupFailure?.let { throw it } ?: remote
        override suspend fun revoke() = Unit
        override suspend fun send(operation: PendingOperation): WorkoutSession {
            sends++
            sentIds.add(operation.id)
            return onSend(operation)
        }
    }
}
