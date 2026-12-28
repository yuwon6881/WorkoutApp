package com.workoutapp.wear.data

import android.content.Context
import com.google.gson.GsonBuilder
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.IOException

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkoutSyncCoordinatorTest {
    private lateinit var context: Context
    private val gson = GsonBuilder().serializeNulls().create()

    @Before
    fun setUp() {
        context = RuntimeEnvironment.getApplication()
        context.deleteDatabase("workout-wear.db")
    }

    @After
    fun tearDown() {
        context.deleteDatabase("workout-wear.db")
    }

    @Test
    fun `offline changes replay in order after the store is reopened`() = runBlocking {
        val server = session()
        val localAfterFirst = patchSession(server, "set-1", 65.0, 9)
        val localAfterSecond = patchSession(localAfterFirst, "set-2", 45.0, 11)
        val first = setOperation("operation-1", "set-1", server, 65.0, 9, sequence = 0)
        val second = setOperation("operation-2", "set-2", localAfterFirst, 45.0, 11, sequence = 0)
        val store = WorkoutStore(context)
        store.enqueue(localAfterFirst.toSnapshot(), first)
        store.enqueue(localAfterSecond.toSnapshot(), second)
        val gateway = FakeWorkoutGateway(server, offline = true)

        val offline = WorkoutSyncCoordinator(context, store, gateway).syncPending()
        assertTrue(offline.pending)
        assertEquals(listOf("operation-1", "operation-2"), store.pendingOperations().map { it.id })
        store.close()

        val restarted = WorkoutStore(context)
        gateway.offline = false
        val result = WorkoutSyncCoordinator(context, restarted, gateway).syncPending()

        assertFalse(result.pending)
        assertTrue(restarted.pendingOperations().isEmpty())
        assertEquals(9, gateway.remote.exercises.single().sets[0].reps)
        assertEquals(11, gateway.remote.exercises.single().sets[1].reps)
        assertEquals(65.0, gateway.remote.exercises.single().sets[0].weightKg!!, 0.001)
        assertEquals(45.0, gateway.remote.exercises.single().sets[1].weightKg!!, 0.001)
        assertEquals(listOf("operation-1", "operation-1", "operation-2"), gateway.sentIds.take(3))
        assertNotEquals("operation-2", gateway.sentIds.last())
        restarted.close()
    }

    @Test
    fun `phone finish releases a queued watch set instead of opening a conflict`() = runBlocking {
        val server = session()
        val store = WorkoutStore(context)
        store.enqueue(server.toSnapshot(), setOperation("late-set", "set-1", server, 65.0, 9, sequence = 0))
        val gateway = FakeWorkoutGateway(server.copy(active = false, revision = server.revision + 1))
        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()
        assertFalse(outcome.conflict)
        assertFalse(outcome.pending)
        assertTrue(store.pendingOperations().isEmpty())
        assertEquals(null, store.readSnapshot())
        store.close()
    }

    @Test
    fun `finish waits behind queued sets and syncs only after those sets are durable`() = runBlocking {
        val server = session()
        val localAfterSet = patchSession(server, "set-1", 65.0, 9)
        val afterFinish = localAfterSet.copy(active = false, finishedAt = "2026-09-25T10:10:00Z")
        val set = setOperation("set-before-finish", "set-1", server, 65.0, 9, sequence = 0)
        val finish = PendingOperation(
            sequence = 0,
            id = "finish-operation",
            type = "finish",
            sessionId = server.id,
            revision = server.revision,
            requestJson = """{"revision":4,"mutationId":"finish-operation","finishedAt":"2026-09-25T10:10:00Z"}""",
            baselineJson = gson.toJson(localAfterSet),
            createdAt = "2026-09-25T10:10:00Z",
            attempted = false
        )
        val store = WorkoutStore(context)
        store.enqueue(localAfterSet.toSnapshot(), set)
        store.enqueue(afterFinish.toSnapshot(pendingFinish = true), finish)
        val gateway = FakeWorkoutGateway(server)

        val result = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertTrue(result.finished)
        assertTrue(store.pendingOperations().isEmpty())
        assertFalse(gateway.remote.active)
        assertEquals(listOf("set-before-finish", "finish-operation"), gateway.sentIds.take(2))
        assertNotEquals("finish-operation", gateway.sentIds.last())
        store.close()
    }

    @Test
    fun `a long offline queue rebases each edit once and syncs without a false review`() = runBlocking {
        val server = session(setCount = 6)
        val store = WorkoutStore(context)
        var local = server
        // Each edit is queued on the watch's own revision, so every one after the first must rebase.
        (1..6).forEach { index ->
            val operation = setOperation("operation-$index", "set-$index", local, 60.0 + index, 8, sequence = 0)
            local = patchSession(local, "set-$index", 60.0 + index, 8)
            store.enqueue(local.toSnapshot(), operation)
        }
        val gateway = FakeWorkoutGateway(server)

        val result = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(result.conflict)
        assertFalse(result.pending)
        assertTrue(store.pendingOperations().isEmpty())
        assertEquals(null, store.readSnapshot()?.conflictOperationId)
        assertTrue(gateway.remote.exercises.single().sets.all { it.done })
        store.close()
    }

    @Test
    fun `a finish queued after a set syncs over the rest that set started`() = runBlocking {
        val server = session()
        val localAfterSet = patchSession(server, "set-1", 65.0, 9)
        val afterFinish = localAfterSet.copy(active = false, finishedAt = "2026-09-25T10:10:00Z")
        val finish = PendingOperation(
            sequence = 0,
            id = "finish-after-rest",
            type = "finish",
            sessionId = server.id,
            revision = server.revision,
            requestJson = """{"revision":4,"mutationId":"finish-after-rest","finishedAt":"2026-09-25T10:10:00Z"}""",
            baselineJson = gson.toJson(localAfterSet),
            createdAt = "2026-09-25T10:10:00Z",
            attempted = false
        )
        val store = WorkoutStore(context)
        store.enqueue(localAfterSet.toSnapshot(), setOperation("set-with-rest", "set-1", server, 65.0, 9, sequence = 0))
        store.enqueue(afterFinish.toSnapshot(pendingFinish = true), finish)
        val gateway = FakeWorkoutGateway(server, startsRest = true)

        val result = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(result.conflict)
        assertTrue(result.finished)
        assertFalse(gateway.remote.active)
        store.close()
    }

    @Test
    fun `acknowledging resume adopts the server rest generation`() = runBlocking {
        val pausedServer = session().copy(
            pausedAt = "2026-09-25T10:05:00Z",
            rest = SessionRest(generation = "paused-gen", status = "paused", pausedRemainingMs = 60_000, durationMs = 90_000)
        )
        val localDeadlineMs = System.currentTimeMillis() + 60_000L
        // The server resumes from the request's occurredAt, so its deadline can differ from the watch's guess.
        val resumedDeadlineMs = localDeadlineMs + 1_500L
        val resumedDeadlineUtc = java.time.Instant.ofEpochMilli(resumedDeadlineMs).toString()
        val localResumed = pausedServer.copy(pausedAt = null).toSnapshot().copy(
            restEndsAtEpochMs = localDeadlineMs,
            restGeneration = "watch-local-resume-gen",
            restDurationMs = 90_000L
        )
        val resumeOp = PendingOperation(
            sequence = 0,
            id = "resume-1",
            type = "resume",
            sessionId = pausedServer.id,
            revision = pausedServer.revision,
            requestJson = """{"revision":${pausedServer.revision},"mutationId":"resume-1","occurredAt":"2026-09-25T10:06:00Z"}""",
            baselineJson = gson.toJson(pausedServer),
            createdAt = "2026-09-25T10:06:00Z",
            attempted = false
        )
        val store = WorkoutStore(context)
        store.enqueue(localResumed, resumeOp)
        val gateway = FakeWorkoutGateway(pausedServer, resumedRest = SessionRest(
            generation = "server-resume-gen",
            status = "running",
            deadlineUtc = resumedDeadlineUtc,
            pausedRemainingMs = 0,
            durationMs = 90_000L
        ))

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(outcome.pending)
        assertFalse(outcome.conflict)
        assertEquals("server-resume-gen", store.readSnapshot()?.restGeneration)
        assertEquals(resumedDeadlineMs, store.readSnapshot()?.restEndsAtEpochMs)
        store.close()
    }

    @Test
    fun `a set that reaches a paused workout takes the pause and its held rest`() = runBlocking {
        val server = session()
        val local = patchSession(server, "set-1", 65.0, 9).copy(rest = SessionRest(generation = "gen-watch", status = "running"))
        val store = WorkoutStore(context)
        store.enqueue(
            local.toSnapshot().copy(restEndsAtEpochMs = System.currentTimeMillis() + 90_000L, restGeneration = "gen-watch", restDurationMs = 90_000L),
            setOperation("set-while-paused", "set-1", server, 65.0, 9, sequence = 0)
        )
        val paused = server.copy(pausedAt = "2026-09-25T10:05:00Z",
            rest = SessionRest(generation = "gen-watch", status = "paused", pausedRemainingMs = 88_000, durationMs = 90_000))

        WorkoutSyncCoordinator(context, store, FakeWorkoutGateway(paused)).syncPending()

        val after = store.readSnapshot()!!
        assertNull(after.restEndsAtEpochMs)
        assertEquals(88_000L, after.pausedRestRemainingMs)
        store.close()
    }

    @Test
    fun `projection keeps the watch's own rest while an edit waits and takes the server's once none does`() {
        val mine = SessionRest(generation = "gen-watch", status = "running", originDeviceId = "watch")
        val server = session().copy(rest = SessionRest(generation = "gen-old", status = "running", originDeviceId = "phone"))
        val local = server.copy(rest = mine)
        val waiting = setOperation("waiting", "set-1", server, 65.0, 9, sequence = 1)

        assertEquals(mine, SessionProjection.project(server, listOf(waiting), local).rest)
        assertEquals(server.rest, SessionProjection.project(server, emptyList(), local).rest)
    }

    @Test
    fun `a resume counts its pause to the second the server does`() {
        assertEquals(61L, pausedSecondsBetween("2026-09-25T10:05:00Z", "2026-09-25T10:06:00.600Z"))
        assertEquals(60L, pausedSecondsBetween("2026-09-25T10:05:00Z", "2026-09-25T10:06:00.400Z"))
        assertEquals(0L, pausedSecondsBetween(null, "2026-09-25T10:06:00Z"))
    }

    @Test
    fun `acknowledging a rest shorten that cleared on the server clears the watch rest`() = runBlocking {
        val runningServer = session().copy(
            rest = SessionRest(generation = "gen-1", status = "running", deadlineUtc = "2026-09-25T10:05:00Z", durationMs = 90_000L)
        )
        val localShortened = runningServer.toSnapshot().copy(
            restEndsAtEpochMs = System.currentTimeMillis() + 15_000L,
            restGeneration = "watch-short-gen",
            restDurationMs = 90_000L
        )
        val shortenOp = PendingOperation(
            sequence = 0,
            id = "shorten-1",
            type = "rest",
            sessionId = runningServer.id,
            revision = runningServer.revision,
            requestJson = """{"revision":${runningServer.revision},"mutationId":"shorten-1","action":"shorten","seconds":30,"generation":"watch-short-gen","expectedGeneration":"gen-1"}""",
            baselineJson = gson.toJson(runningServer),
            createdAt = "2026-09-25T10:04:50Z",
            attempted = false
        )
        val store = WorkoutStore(context)
        store.enqueue(localShortened, shortenOp)
        val gateway = FakeWorkoutGateway(runningServer, restResult = SessionRest(generation = null, status = "idle"))

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertFalse(outcome.pending)
        assertFalse(outcome.conflict)
        assertEquals(null, store.readSnapshot()?.restGeneration)
        assertEquals(null, store.readSnapshot()?.restEndsAtEpochMs)
        store.close()
    }

    @Test
    fun `choosing use workoutapp on a rest conflict immediately adopts the server rest`() = runBlocking {
        val serverDeadlineMs = System.currentTimeMillis() + 90_000L
        val serverRest = SessionRest(
            generation = "phone-rest-gen",
            status = "running",
            deadlineUtc = java.time.Instant.ofEpochMilli(serverDeadlineMs).toString(),
            durationMs = 120_000L
        )
        val remote = session().copy(revision = 5, rest = serverRest)
        val restOp = PendingOperation(
            sequence = 0,
            id = "rest-conflict-op",
            type = "rest",
            sessionId = remote.id,
            revision = 4,
            requestJson = """{"revision":4,"mutationId":"rest-conflict-op","action":"skip","generation":"watch-skip","expectedGeneration":"old-gen"}""",
            baselineJson = gson.toJson(session()),
            createdAt = "2026-09-25T10:00:00Z",
            attempted = true
        )
        val conflicted = session().toSnapshot().copy(
            restEndsAtEpochMs = null,
            restGeneration = null,
            conflictOperationId = restOp.id,
            conflictSession = remote
        )
        val store = WorkoutStore(context)
        store.enqueue(conflicted, restOp)
        val gateway = FakeWorkoutGateway(remote)

        WorkoutSyncCoordinator(context, store, gateway).resolveConflict(keepWatchValue = false)

        val resolved = store.readSnapshot()!!
        assertEquals(null, resolved.conflictOperationId)
        assertEquals("phone-rest-gen", resolved.restGeneration)
        assertEquals(serverDeadlineMs, resolved.restEndsAtEpochMs)
        assertEquals(120_000L, resolved.restDurationMs)
        store.close()
    }

    @Test
    fun `keep watch on already paused workout resolves instead of looping`() = runBlocking {
        val remote = session().copy(revision = 5, pausedAt = "2026-09-25T10:05:00Z")
        val pauseOp = PendingOperation(
            sequence = 0,
            id = "pause-conflict-op",
            type = "pause",
            sessionId = remote.id,
            revision = 4,
            requestJson = """{"revision":4,"mutationId":"pause-conflict-op","occurredAt":"2026-09-25T10:04:00Z"}""",
            baselineJson = gson.toJson(session()),
            createdAt = "2026-09-25T10:04:00Z",
            attempted = true
        )
        val conflicted = session().toSnapshot().copy(
            conflictOperationId = pauseOp.id,
            conflictSession = remote
        )
        val store = WorkoutStore(context)
        store.enqueue(conflicted, pauseOp)
        val gateway = FakeWorkoutGateway(remote)

        WorkoutSyncCoordinator(context, store, gateway).resolveConflict(keepWatchValue = true)

        assertTrue(store.pendingOperations().isEmpty())
        assertEquals(null, store.readSnapshot()?.conflictOperationId)
        assertEquals("2026-09-25T10:05:00Z", store.readSnapshot()?.session?.pausedAt)
        store.close()
    }

    @Test
    fun `session projection accumulates pausedSeconds for queued resume operations`() {
        val paused = session().copy(pausedAt = "2026-09-25T10:05:00Z", pausedSeconds = 60L)
        val resumeOp = PendingOperation(
            sequence = 1,
            id = "resume-1",
            type = "resume",
            sessionId = paused.id,
            revision = paused.revision,
            requestJson = """{"revision":${paused.revision},"mutationId":"resume-1","occurredAt":"2026-09-25T10:10:00Z"}""",
            baselineJson = gson.toJson(paused),
            createdAt = "2026-09-25T10:10:00Z",
            attempted = false
        )

        val projected = SessionProjection.project(paused, listOf(resumeOp))

        assertEquals(null, projected.pausedAt)
        assertEquals(360L, projected.pausedSeconds)
    }

    @Test
    fun `rejected finish clears pendingFinish even when follow up lookup fails`() = runBlocking {
        val base = session()
        val finishOp = PendingOperation(
            sequence = 0,
            id = "finish-bad",
            type = "finish",
            sessionId = base.id,
            revision = base.revision,
            requestJson = """{"revision":${base.revision},"mutationId":"finish-bad","finishedAt":"2026-09-25T10:20:00Z"}""",
            baselineJson = gson.toJson(base),
            createdAt = "2026-09-25T10:20:00Z",
            attempted = false
        )
        val store = WorkoutStore(context)
        store.enqueue(base.toSnapshot().copy(pendingFinish = true), finishOp)
        val gateway = object : WorkoutGateway {
            override suspend fun startPairing(): PairingStart = error("Unused in this test")
            override suspend fun pairingStatus(pairingId: String): PairingStatus = error("Unused in this test")
            override suspend fun active(): ActiveWorkoutResponse = ActiveWorkoutResponse(session = base)
            override suspend fun revoke() = Unit
            override suspend fun send(operation: PendingOperation): WorkoutSession =
                throw ApiFailure(400, "Complete at least one working set to save this workout.")
            override suspend fun workout(sessionId: String): WorkoutSession =
                throw java.io.IOException("offline")
        }

        WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertTrue(store.pendingOperations().isEmpty())
        assertFalse(store.readSnapshot()!!.pendingFinish)
        store.close()
    }

    private fun draftOperation(id: String, setId: String, baseline: WorkoutSession, weightKg: Double) =
        setOperation(id, setId, baseline, weightKg, 8, sequence = 0).let { it.copy(requestJson = it.requestJson.replace("\"done\":true", "\"done\":false")) }

    @Test
    fun `a typed value is dropped quietly when the phone has closed the workout or removed the set`() = runBlocking {
        val server = session()
        listOf(
            server.copy(active = false, revision = 5),
            server.copy(revision = 5, exercises = server.exercises.map { it.copy(sets = it.sets.drop(1)) })
        ).forEach { remote ->
            context.deleteDatabase("workout-wear.db")
            val store = WorkoutStore(context)
            store.enqueue(server.toSnapshot(), draftOperation("draft", "set-1", server, 62.5))
            WorkoutSyncCoordinator(context, store, FakeWorkoutGateway(remote)).syncPending()
            assertTrue(store.pendingOperations().isEmpty())
            assertNull(store.readSnapshot()?.conflictOperationId)
            assertFalse(store.notice.value.orEmpty().contains("not", ignoreCase = true))
            store.close()
        }
    }

    @Test
    fun `a value typed while an earlier one is being sent waits its own turn`() {
        val server = session()
        val store = WorkoutStore(context)
        store.enqueueOrReplaceDraftIfCurrent(server.toSnapshot().also(store::saveSnapshot), server.toSnapshot(), draftOperation("first", "set-1", server, 62.5))
        store.enqueueOrReplaceDraftIfCurrent(server.toSnapshot(), server.toSnapshot(), draftOperation("second", "set-1", server, 65.0))
        assertEquals(listOf("second"), store.pendingOperations().map { it.id })

        assertEquals("second", store.takeNextOperation()?.id)
        store.enqueueOrReplaceDraftIfCurrent(server.toSnapshot(), server.toSnapshot(), draftOperation("third", "set-1", server, 67.5))
        assertEquals(listOf("second", "third"), store.pendingOperations().map { it.id })
        store.close()
    }

    @Test
    fun `an undo survives changing the reps after it, and syncs over an unrelated phone edit`() = runBlocking {
        val (store, logged, undone) = undoThenChangeReps()
        assertEquals(listOf("undo", "reps"), store.pendingOperations().map { it.id })

        val gateway = FakeWorkoutGateway(patchSession(logged, "set-2", 42.5, 9).copy(revision = 5))
        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertEquals(false, outcome.pending)
        val set = gateway.remote.exercises.single().sets.first { it.id == "set-1" }
        assertEquals(false, set.done)
        assertEquals(6, set.reps)
        assertEquals(false, store.readSnapshot()!!.session.exercises.single().sets.first { it.id == "set-1" }.done)
        assertEquals(undone.id, gateway.remote.id)
        store.close()
    }

    @Test
    fun `an undo the phone's edit collides with goes to review instead of vanishing`() = runBlocking {
        val (store, logged, _) = undoThenChangeReps()
        // The phone corrected the same logged set meanwhile.
        val gateway = FakeWorkoutGateway(patchSession(logged, "set-1", 70.0, 8).copy(revision = 5))

        val outcome = WorkoutSyncCoordinator(context, store, gateway).syncPending()

        assertTrue(outcome.conflict)
        assertEquals("undo", store.pendingOperations().first().id)
        assertEquals("undo", store.readSnapshot()!!.conflictOperationId)
        store.close()
    }

    /** Set 1 is logged in WorkoutApp; offline, the watch takes it back and then turns the crown on its reps. */
    private fun undoThenChangeReps(): Triple<WorkoutStore, WorkoutSession, WorkoutSession> {
        val logged = patchSession(session(), "set-1", 60.0, 8)
        fun open(reps: Int) = logged.copy(exercises = logged.exercises.map { exercise ->
            exercise.copy(sets = exercise.sets.map { if (it.id == "set-1") it.copy(done = false, reps = reps) else it })
        })
        val undone = open(8)
        val store = WorkoutStore(context)
        store.enqueue(undone.toSnapshot(), openOperation("undo", logged, 8))
        store.enqueueOrReplaceDraftIfCurrent(undone.toSnapshot(), open(7).toSnapshot(), openOperation("first", undone, 7))
        store.enqueueOrReplaceDraftIfCurrent(open(7).toSnapshot(), open(6).toSnapshot(), openOperation("reps", open(7), 6))
        return Triple(store, logged, undone)
    }

    private fun openOperation(id: String, baseline: WorkoutSession, reps: Int) =
        setOperation(id, "set-1", baseline, 60.0, reps, 0).let { it.copy(requestJson = it.requestJson.replace("\"done\":true", "\"done\":false")) }

    private fun setOperation(id: String, setId: String, baseline: WorkoutSession, weightKg: Double, reps: Int, sequence: Long) = PendingOperation(
        sequence = sequence,
        id = id,
        type = "set",
        sessionId = baseline.id,
        setId = setId,
        revision = baseline.revision,
        requestJson = """{"revision":${baseline.revision},"mutationId":"$id","weightKg":$weightKg,"reps":$reps,"rpe":8,"rir":"2","done":true,"warmup":false,"resistanceMode":"external"}""",
        baselineJson = gson.toJson(baseline),
        createdAt = "2026-09-25T10:00:00Z",
        attempted = false
    )

    private fun session(setCount: Int = 2): WorkoutSession = WorkoutSession(
        id = "workout-1",
        revision = 4,
        exercises = listOf(WorkoutExercise(
            id = "exercise-1",
            name = "Bench press",
            position = 0,
            prescription = List(setCount) { SetPrescription(8, 10) },
            sets = listOf(
                WorkoutSet(id = "set-1", position = 0, weightKg = 60.0, reps = 8),
                WorkoutSet(id = "set-2", position = 1, weightKg = 40.0, reps = 10)
            ) + (3..setCount).map { WorkoutSet(id = "set-$it", position = it - 1, weightKg = 60.0, reps = 8) }
        ))
    )

    private fun patchSession(session: WorkoutSession, setId: String, weightKg: Double, reps: Int): WorkoutSession = session.copy(
        exercises = session.exercises.map { exercise -> exercise.copy(sets = exercise.sets.map { set ->
            if (set.id == setId) set.copy(weightKg = weightKg, reps = reps, rpe = 8.0, rir = "2", done = true) else set
        }) }
    )

    private fun WorkoutSession.toSnapshot(pendingFinish: Boolean = false) = WorkoutSnapshot(
        session = this,
        unit = "kg",
        defaultRestSeconds = 90,
        activeExerciseId = "exercise-1",
        pendingFinish = pendingFinish
    )

    /** Enforces revisions like the API; [startsRest] mirrors a logged working set starting a rest. */
    private class FakeWorkoutGateway(
        start: WorkoutSession,
        var offline: Boolean = false,
        private val startsRest: Boolean = false,
        private val resumedRest: SessionRest? = null,
        private val restResult: SessionRest? = null
    ) : WorkoutGateway {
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
            if (offline) throw IOException("offline")
            if (operation.revision != remote.revision) throw ApiFailure(409, "stale revision")
            val request = JsonParser.parseString(operation.requestJson).asJsonObject
            remote = when (operation.type) {
                "set" -> applySet(operation, request)
                "finish" -> remote.copy(active = false, finishedAt = request.get("finishedAt").asString, revision = remote.revision + 1)
                "pause" -> remote.copy(pausedAt = request.get("occurredAt").asString, revision = remote.revision + 1)
                "resume" -> remote.copy(pausedAt = null, revision = remote.revision + 1, rest = resumedRest ?: remote.rest)
                "rest" -> remote.copy(revision = remote.revision + 1, rest = restResult ?: remote.rest)
                else -> error("Unexpected operation ${operation.type}")
            }
            return remote
        }

        private fun applySet(operation: PendingOperation, request: JsonObject): WorkoutSession {
            val target = operation.setId
            val exercises = remote.exercises.map { exercise -> exercise.copy(sets = exercise.sets.map { set ->
                if (set.id != target) set else set.copy(
                    weightKg = nullableDouble(request, "weightKg", set.weightKg),
                    reps = nullableInt(request, "reps", set.reps),
                    rpe = nullableDouble(request, "rpe", set.rpe),
                    rir = nullableString(request, "rir", set.rir),
                    done = request.get("done").asBoolean
                )
            }) }
            val rest = if (startsRest) SessionRest(generation = "rest-${operation.id}", status = "running", deadlineUtc = "2026-09-25T10:12:00Z") else remote.rest
            return remote.copy(exercises = exercises, revision = remote.revision + 1, rest = rest)
        }

        private fun nullableDouble(json: JsonObject, key: String, fallback: Double?): Double? =
            if (!json.has(key) || json.get(key).isJsonNull) fallback else json.get(key).asDouble

        private fun nullableInt(json: JsonObject, key: String, fallback: Int?): Int? =
            if (!json.has(key) || json.get(key).isJsonNull) fallback else json.get(key).asInt

        private fun nullableString(json: JsonObject, key: String, fallback: String?): String? =
            if (!json.has(key) || json.get(key) == JsonNull.INSTANCE) fallback else json.get(key).asString
    }
}
