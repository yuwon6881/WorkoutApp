package com.workoutapp.wear.data

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

class ServerClockTest {
    @After fun tearDown() = ServerClock.reset()

    @Test
    fun `a slow watch clock is measured without the time the server worked`() {
        ServerClock.note("11240 11540", 10_000, 10_380)
        assertEquals(21_200L, ServerClock.toServer(20_000))
        assertEquals(20_000L, ServerClock.toWatch(21_200))
    }

    @Test
    fun `the quickest answer is kept until the clock changes`() {
        ServerClock.note(null, 0, 10)
        ServerClock.note("soon", 0, 10)
        assertEquals(0L, ServerClock.toServer(0))
        ServerClock.note("11010 11010", 10_000, 10_020)
        ServerClock.note("13000 13000", 12_000, 12_500)
        ServerClock.note("99999 99999", 13_000, 16_000)
        assertEquals(1_000L, ServerClock.toServer(0))
        ServerClock.note("15050 15050", 20_000, 20_100)
        assertEquals(-5_000L, ServerClock.toServer(0))
    }

    @Test
    fun `a rest is adopted on the watch clock and small wobbles leave it alone`() {
        val deadline = java.time.Instant.parse("2027-01-15T08:01:00Z").toEpochMilli()
        val rest = SessionRest(generation = "r", status = "running", deadlineUtc = "2027-01-15T08:01:00Z", durationMs = 90_000)
        val session = WorkoutSession(id = "w", revision = 1, rest = rest)
        ServerClock.note("11000 11000", 10_000, 10_000)
        val idle = WorkoutSnapshot(session = session, unit = "kg", defaultRestSeconds = 90)
        val adopted = RestSync.forAdoption(idle, session, emptyList(), deadline - 60_000)
        assertEquals(deadline - 1_000, adopted.deadlineMs)

        val local = idle.copy(restEndsAtEpochMs = deadline - 1_040, restGeneration = "r")
        assertEquals(deadline - 1_040, RestSync.forAdoption(local, session, emptyList(), deadline - 60_000).deadlineMs)
        val off = local.copy(restEndsAtEpochMs = deadline)
        assertEquals(deadline - 1_000, RestSync.forAdoption(off, session, emptyList(), deadline - 60_000).deadlineMs)
    }
}
