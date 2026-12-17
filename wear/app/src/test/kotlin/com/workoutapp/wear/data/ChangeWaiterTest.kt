package com.workoutapp.wear.data

import com.workoutapp.wear.ui.FakeWorkouts
import kotlinx.coroutines.runBlocking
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
        fun waiter() = ChangeWaiter(store, this, { now }) { changed ->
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
}
