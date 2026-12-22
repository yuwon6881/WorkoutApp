package com.workoutapp.wear.data

import com.workoutapp.wear.ui.FakeWorkouts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ChangeWaiterTest {
    private val context = RuntimeEnvironment.getApplication()
    private val session = FakeWorkouts.session
    private lateinit var store: WorkoutStore

    @Before
    fun setUp() {
        context.deleteDatabase("workout-wear.db")
        store = WorkoutStore(context)
        store.saveSnapshot(FakeWorkouts.snapshot())
    }

    @After
    fun tearDown() {
        store.close()
        context.deleteDatabase("workout-wear.db")
    }

    @Test
    fun `a watch left with nothing to show reads at once instead of holding a question`() = runBlocking {
        val server = Server(heldMs = 15_000) { ActiveVersion() }
        var unread = true
        val waiter = ChangeWaiter(store, server, clock = { server.now }, unread = { unread })
        assertTrue(waiter.await(30_000))
        assertTrue(server.asked.isEmpty())
        unread = false
        store.clearAll()
        assertFalse(waiter.await(30_000))
        assertEquals(2, server.asked.size)
    }

    /** Each answer moves the clock by how long WorkoutApp held it. */
    private inner class Server(private val heldMs: Long, private val answer: (Int) -> ActiveVersion) : WorkoutGateway {
        var now = 0L
        val asked = mutableListOf<Pair<Int?, Int>>()
        override suspend fun activeVersion(sessionId: String?, revision: Int?, waitSeconds: Int): ActiveVersion {
            asked += revision to waitSeconds
            now += heldMs
            return answer(asked.size)
        }
        override suspend fun startPairing(): PairingStart = error("Unused")
        override suspend fun pairingStatus(pairingId: String): PairingStatus = error("Unused")
        override suspend fun active(): ActiveWorkoutResponse = error("Unused")
        override suspend fun workout(sessionId: String): WorkoutSession = error("Unused")
        override suspend fun send(operation: PendingOperation): WorkoutSession = error("Unused")
        override suspend fun revoke() = Unit
        val shown = mutableListOf<Int>()
        val pauses = mutableListOf<Long>()
        var responses = 0
        fun waiter(settings: String? = null, nextSendAtMs: Long = 0L) = ChangeWaiter(
            store, this,
            clock = { now },
            knownSettings = { settings },
            nextSendAtMs = { nextSendAtMs },
            pause = { pauses += it; now += it },
            onResponse = { responses++ }
        ) { changed ->
            shown += changed.revision
            store.update { current, _ -> current!!.copy(session = changed) }
        }
    }

    @Test
    fun `a change on the phone ends the wait, and so does finishing there`() = runBlocking {
        assertTrue(Server(3_000) { ActiveVersion(session.id, session.revision + 1) }.waiter().await(30_000))
        assertTrue(Server(3_000) { ActiveVersion() }.waiter().await(30_000))
    }

    @Test
    fun `the changed workout is shown from the same answer without another read, a finished one needs it`() = runBlocking {
        val moved = session.copy(revision = session.revision + 1)
        val server = Server(15_000) { ActiveVersion(moved.id, moved.revision, moved) }
        assertFalse(server.waiter().await(30_000))
        assertEquals(listOf(moved.revision), server.shown)
        assertEquals(listOf(session.revision, moved.revision), server.asked.map { it.first })

        val finished = Server(3_000) { ActiveVersion(session = moved.copy(active = false)) }
        assertTrue(finished.waiter().await(30_000))
        assertTrue(finished.shown.isEmpty())
    }

    @Test
    fun `a quiet workout is asked about only as often as the server lets go`() = runBlocking {
        val server = Server(15_000) { ActiveVersion(session.id, session.revision) }
        assertFalse(server.waiter().await(30_000))
        assertEquals(listOf(session.revision to 15, session.revision to 15), server.asked)
        assertTrue(server.pauses.isEmpty())
    }

    @Test
    fun `repeated successful replies that do not hold are paced within the wait budget`() = runBlocking {
        val server = Server(0) { ActiveVersion(session.id, session.revision, settings = "a") }
        val waiter = server.waiter(settings = "a")
        assertFalse(waiter.await(30_000))
        assertTrue(waiter.settingsStand)
        assertEquals(listOf(500L, 10_000L, 10_000L, 9_500L), server.pauses)
        assertEquals(4, server.asked.size)
    }

    @Test
    fun `adopting a workout still reads settings if the version answer changed their tag`() = runBlocking {
        val moved = session.copy(revision = session.revision + 1)
        val server = Server(15_000) { ActiveVersion(moved.id, moved.revision, moved, settings = "b") }
        val waiter = server.waiter(settings = "a")
        assertTrue(waiter.await(15_000))
        assertEquals(listOf(moved.revision), server.shown)
        assertFalse(waiter.settingsStand)
    }

    @Test
    fun `a missing settings tag cannot inherit confirmation from an earlier answer`() = runBlocking {
        val server = Server(15_000) { call ->
            ActiveVersion(session.id, session.revision, settings = "a".takeIf { call == 1 })
        }
        val waiter = server.waiter(settings = "a")
        assertFalse(waiter.await(30_000))
        assertFalse(waiter.settingsStand)
    }

    @Test
    fun `settings changed elsewhere end the wait, settings that stand need no read of their own`() = runBlocking {
        val server = Server(15_000) { ActiveVersion(session.id, session.revision, settings = "b") }
        val stale = server.waiter(settings = "a")
        assertTrue(stale.await(30_000))
        assertFalse(stale.settingsStand)
        val current = server.waiter(settings = "b")
        assertFalse(current.await(30_000))
        assertTrue(current.settingsStand)
        // A server that does not say leaves it to the next full read.
        val silent = Server(15_000) { ActiveVersion(session.id, session.revision) }.waiter(settings = "b")
        assertFalse(silent.await(30_000))
        assertFalse(silent.settingsStand)
    }

    @Test
    fun `a refused edit is not sent again before its time, and one that gets through starts the wait again`() = runBlocking {
        val edit = FakeWorkouts.operation("set", FakeWorkouts.bench.sets[1].id)
        store.enqueueIfCurrent(store.readSnapshot()!!, store.readSnapshot()!!, edit)
        val server = Server(15_000) { ActiveVersion(session.id, session.revision) }
        val began = System.nanoTime()
        assertTrue(server.waiter(nextSendAtMs = 2_600).await(30_000))
        assertTrue("Came back after ${(System.nanoTime() - began) / 1_000_000} ms", System.nanoTime() - began >= 2_500_000_000)
        assertTrue("Nothing is asked around a queued edit", server.asked.isEmpty())
        assertEquals("A local timeout does not count as a server response", 0, server.responses)

        val waiting = async(Dispatchers.Default) { server.waiter(nextSendAtMs = Long.MAX_VALUE).await(30_000) }
        delay(200)
        assertTrue(waiting.isActive)
        store.clearAll()
        store.saveSnapshot(FakeWorkouts.snapshot())
        assertFalse(withTimeout(10_000) { waiting.await() })
        assertEquals(2, server.asked.size)
        assertEquals(2, server.responses)
    }

    @Test
    fun `the odd part of a second left over is not asked for`() = runBlocking {
        val server = Server(14_000) { ActiveVersion(session.id, session.revision) }
        assertFalse(server.waiter().await(14_400))
        assertEquals(1, server.asked.size)
    }

    @Test
    fun `an edit saved from here while waiting is not read back`() = runBlocking {
        val server = Server(15_000) { call ->
            // The first answer is the watch's own set, acknowledged meanwhile.
            if (call == 1) store.update { current, _ -> current!!.copy(session = session.copy(revision = session.revision + 1)) }
            ActiveVersion(session.id, session.revision + 1)
        }
        assertFalse(server.waiter().await(30_000))
        assertEquals(listOf(session.revision, session.revision + 1), server.asked.map { it.first })
    }

    @Test
    fun `a focus change on the phone updates the watch without a full refresh`() = runBlocking {
        val rowId = session.exercises[1].id
        val focusAt = "2026-12-19T06:05:00.000Z"
        val applied = mutableListOf<Pair<String, String>>()
        val server = Server(15_000) {
            ActiveVersion(session.id, session.revision, activeExerciseId = rowId, activeExerciseUpdatedAt = focusAt)
        }
        val waiter = ChangeWaiter(
            store, server,
            clock = { server.now },
            pause = { server.pauses += it; server.now += it },
            onFocusChanged = { _, exerciseId, updatedAt ->
                applied += exerciseId to updatedAt
                store.update { current, _ -> current!!.copy(activeExerciseId = exerciseId, activeExerciseUpdatedAt = updatedAt) }
            }
        )
        assertFalse(waiter.await(30_000))
        assertEquals(listOf(rowId to focusAt), applied)
        assertEquals(rowId, store.readSnapshot()?.activeExerciseId)
        assertEquals(focusAt, store.readSnapshot()?.activeExerciseUpdatedAt)
    }
}
