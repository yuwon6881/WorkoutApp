package com.workoutapp.wear.data

import org.junit.Assert.assertEquals
import org.junit.Test

class RestSyncTest {
    private val now = 1_800_000_000_000L
    private val serverRest = SessionRest(
        generation = "phone-rest",
        status = "running",
        deadlineUtc = "2027-01-15T08:01:00Z",
        durationMs = 90_000L
    )
    private val serverDeadline = java.time.Instant.parse("2027-01-15T08:01:00Z").toEpochMilli()

    @Test
    fun `an idle watch takes the rest and duration the server is running`() {
        val local = snapshot(revision = 4)
        val remote = local.session.copy(revision = 5, rest = serverRest)

        assertEquals(
            RestSyncState(serverDeadline, "phone-rest", null, 90_000L),
            RestSync.forAdoption(local, remote, emptyList(), serverDeadline - 30_000)
        )
    }

    @Test
    fun `a queued pause keeps the rest the watch froze`() {
        val local = snapshot(revision = 4).copy(pausedRestRemainingMs = 42_000L, restDurationMs = 120_000L)
        val remote = local.session.copy(revision = 5, rest = serverRest)
        val pause = PendingOperation(1, "pause-1", "pause", local.session.id, null, 4, "{}", "{}", "2027-01-15T08:00:00Z", false)

        assertEquals(
            RestSyncState(null, null, 42_000L, 120_000L),
            RestSync.forAdoption(local, remote, listOf(pause), serverDeadline - 30_000)
        )
    }

    @Test
    fun `a rest this watch already alerted for is not counted again`() {
        val local = snapshot(revision = 5).copy(alertedRestGeneration = "phone-rest")
        val remote = local.session.copy(revision = 5, rest = serverRest)

        assertEquals(RestSyncState(), RestSync.forAdoption(local, remote, emptyList(), serverDeadline - 500))
    }

    @Test
    fun `a rest the server already calls over still buzzes here`() {
        // The watch clock runs a moment behind: its last check before the alert hears the rest has ended.
        val local = snapshot(revision = 5).copy(restEndsAtEpochMs = serverDeadline, restGeneration = "phone-rest", restDurationMs = 90_000L)
        val kept = RestSyncState(serverDeadline, "phone-rest", null, 90_000L)
        val elapsed = local.session.copy(rest = serverRest.copy(status = "elapsed"))

        assertEquals(kept, RestSync.forAdoption(local, elapsed, emptyList(), serverDeadline - 800))
        // The same when the answer lands just after the deadline but before the alert was claimed.
        assertEquals(kept, RestSync.forAdoption(local, local.session.copy(rest = serverRest), emptyList(), serverDeadline + 5))
    }

    @Test
    fun `a rest skipped or replaced on the phone stops the one here`() {
        val local = snapshot(revision = 5).copy(restEndsAtEpochMs = serverDeadline, restGeneration = "phone-rest", restDurationMs = 90_000L)
        val skipped = local.session.copy(revision = 6, rest = SessionRest(generation = null, status = "idle"))
        val replaced = local.session.copy(revision = 6, rest = serverRest.copy(generation = "phone-rest-2"))

        assertEquals(RestSyncState(), RestSync.forAdoption(local, skipped, emptyList(), serverDeadline - 800))
        assertEquals("phone-rest-2", RestSync.forAdoption(local, replaced, emptyList(), serverDeadline - 800).generation)
    }

    @Test
    fun `a read older than the watch copy keeps the watch rest`() {
        val local = snapshot(revision = 6).copy(restEndsAtEpochMs = now + 60_000, restGeneration = "watch-rest", restDurationMs = 90_000L)
        val remote = local.session.copy(revision = 5, rest = null)

        assertEquals(
            RestSyncState(now + 60_000, "watch-rest", null, 90_000L),
            RestSync.forAdoption(local, remote, emptyList(), now)
        )
    }

    private fun snapshot(revision: Int) = WorkoutSnapshot(
        session = WorkoutSession(id = "workout-1", revision = revision),
        unit = "kg",
        defaultRestSeconds = 90
    )
}
