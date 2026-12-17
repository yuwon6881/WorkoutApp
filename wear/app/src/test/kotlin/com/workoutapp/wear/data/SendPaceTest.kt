package com.workoutapp.wear.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SendPaceTest {
    private var now = 1_000L
    private val pace = SendPace { now }
    private val refused = SyncOutcome(pending = true, message = "Too many requests.")

    @Test
    fun `a server that keeps refusing is asked less and less often, up to a quarter of a minute`() {
        assertTrue(pace.isDue)
        val waits = (1..6).map { pace.record(refused); pace.nextAtMs - now }
        assertEquals(listOf(2_000L, 4_000L, 8_000L, 15_000L, 15_000L, 15_000L), waits)
        assertFalse(pace.isDue)
        now += 15_000
        assertTrue(pace.isDue)
    }

    @Test
    fun `a sent queue starts over, and a lost connection is never waited out`() {
        repeat(3) { pace.record(refused) }
        pace.record(SyncOutcome())
        assertTrue(pace.isDue)
        pace.record(refused)
        assertEquals(2_000L, pace.nextAtMs - now)
        pace.record(SyncOutcome(pending = true, message = WorkoutSyncCoordinator.OFFLINE_MESSAGE))
        assertTrue(pace.isDue)
    }
}
