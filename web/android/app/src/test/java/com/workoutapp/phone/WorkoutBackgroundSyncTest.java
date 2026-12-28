package com.workoutapp.phone;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

public class WorkoutBackgroundSyncTest {
    private static RestSnapshot baseSnapshot(int revision) {
        return new RestSnapshot(
                "sess-1", "gen-1", RestSnapshot.IDLE, 0L, 0L,
                1_700_000_000_000L, 0L, 0L, true, true, true,
                "epoch-1", 4L, 0L, "Paused Deadlift \u00b7 set 3 \u00b7 120 kg \u00d7 5",
                "https://workout-one-mocha.vercel.app", revision, "kg");
    }

    @Test
    public void updatesNextUpAndRestWhenWatchLogsLastSetOfExercise() {
        RestSnapshot current = baseSnapshot(3);
        long now = WorkoutBackgroundSync.parseIsoUtcMs("2026-12-18T05:00:00Z");
        String body = "{"
                + "\"id\":\"sess-1\","
                + "\"revision\":4,"
                + "\"session\":{"
                + "  \"id\":\"sess-1\","
                + "  \"revision\":4,"
                + "  \"active\":true,"
                + "  \"pausedAt\":null,"
                + "  \"pausedSeconds\":0,"
                + "  \"rest\":{\"status\":\"running\",\"deadlineUtc\":\"2026-12-18T05:01:30Z\",\"durationMs\":90000,\"generation\":\"gen-2\"},"
                + "  \"exercises\":["
                + "    {\"name\":\"Paused Deadlift\",\"sets\":[{\"done\":true,\"weightKg\":120,\"reps\":5}]},"
                + "    {\"name\":\"Barbell Row\",\"sets\":[{\"done\":false,\"weightKg\":80,\"reps\":8}]}"
                + "  ]"
                + "}}";

        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, now, 0L);

        assertEquals(WorkoutBackgroundSync.Result.Kind.UPDATED, result.kind);
        assertNotNull(result.updated);
        assertEquals(4, result.updated.revision);
        assertEquals("gen-2", result.updated.generation);
        assertEquals(RestSnapshot.RUNNING, result.updated.status);
        assertEquals(now + 90_000L, result.updated.deadlineMs);
        assertEquals(90_000L, result.updated.totalMs);
        assertEquals("Barbell Row \u00b7 set 1 \u00b7 80 kg \u00d7 8", result.updated.nextUp);
        assertEquals(current.epoch, result.updated.epoch);
        assertEquals(current.sequence, result.updated.sequence);
    }

    @Test
    public void clearsNextUpWhenAllSetsAreLogged() {
        RestSnapshot current = baseSnapshot(4);
        long now = WorkoutBackgroundSync.parseIsoUtcMs("2026-12-18T05:00:00Z");
        String body = "{"
                + "\"id\":\"sess-1\","
                + "\"revision\":5,"
                + "\"session\":{"
                + "  \"id\":\"sess-1\","
                + "  \"revision\":5,"
                + "  \"active\":true,"
                + "  \"pausedAt\":null,"
                + "  \"pausedSeconds\":0,"
                + "  \"rest\":{\"status\":\"idle\",\"generation\":\"\"},"
                + "  \"exercises\":["
                + "    {\"name\":\"Paused Deadlift\",\"sets\":[{\"done\":true,\"weightKg\":120,\"reps\":5}]}"
                + "  ]"
                + "}}";

        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, now, 0L);

        assertEquals(WorkoutBackgroundSync.Result.Kind.UPDATED, result.kind);
        assertNotNull(result.updated);
        assertNull(result.updated.nextUp);
        assertEquals(RestSnapshot.IDLE, result.updated.status);
    }

    @Test
    public void aRestSkippedOnTheWatchLeavesNoGenerationBehind() {
        String body = "{\"id\":\"sess-1\",\"revision\":5,\"session\":{\"id\":\"sess-1\",\"revision\":5,\"active\":true,"
                + "\"rest\":{\"status\":\"idle\",\"generation\":null,\"deadlineUtc\":null},\"exercises\":[]}}";

        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(baseSnapshot(4), body, 0L, 0L);

        assertNotNull(result.updated);
        assertEquals("", result.updated.generation);
        assertEquals(RestSnapshot.IDLE, result.updated.status);
    }

    @Test
    public void reportsFinishedWhenWatchEndsWorkout() {
        RestSnapshot current = baseSnapshot(4);
        String body = "{\"id\":null,\"revision\":null}";
        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, 1_700_000_000_000L, 0L);
        assertEquals(WorkoutBackgroundSync.Result.Kind.FINISHED, result.kind);
    }

    @Test
    public void anIncompleteVersionReplyDoesNotFinishTheWorkout() {
        RestSnapshot current = baseSnapshot(4);
        assertEquals(WorkoutBackgroundSync.Result.Kind.UNCHANGED,
                WorkoutBackgroundSync.parseRemoteUpdate(current, "{}", 1_700_000_000_000L, 0L).kind);
    }

    @Test
    public void aDifferentOpenWorkoutClosesThisNotificationWithoutAdoptingItsState() {
        RestSnapshot current = baseSnapshot(4);
        String body = "{\"id\":\"sess-2\",\"revision\":5,\"session\":{"
                + "\"id\":\"sess-2\",\"revision\":5,\"active\":true,\"exercises\":[]}}";
        assertEquals(WorkoutBackgroundSync.Result.Kind.FINISHED,
                WorkoutBackgroundSync.parseRemoteUpdate(current, body, 1_700_000_000_000L, 0L).kind);
    }

    @Test
    public void ignoresStaleOrUnchangedRevision() {
        RestSnapshot current = baseSnapshot(5);
        String body = "{\"id\":\"sess-1\",\"revision\":5}";
        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, 1_700_000_000_000L, 0L);
        assertEquals(WorkoutBackgroundSync.Result.Kind.UNCHANGED, result.kind);
    }

    @Test
    public void anOpenWorkoutWithoutSetsClearsOnlyNextUp() {
        RestSnapshot current = baseSnapshot(4);
        String body = "{\"id\":\"sess-1\",\"revision\":5,\"session\":{"
                + "\"id\":\"sess-1\",\"revision\":5,\"active\":true,\"exercises\":[{\"name\":\"Row\",\"sets\":[]}]}}";
        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, 1_700_000_000_000L, 0L);

        assertEquals(WorkoutBackgroundSync.Result.Kind.UPDATED, result.kind);
        assertEquals(current.sessionId, result.updated.sessionId);
        assertEquals(current.startedAtMs, result.updated.startedAtMs);
        assertEquals(5, result.updated.revision);
        assertNull(result.updated.nextUp);
    }

    @Test
    public void movesServerTimesOntoThisDevicesClock() {
        RestSnapshot current = baseSnapshot(3);
        // The server's clock runs 4 s ahead of this phone's.
        long offset = 4_000L;
        long now = WorkoutBackgroundSync.parseIsoUtcMs("2026-12-18T05:00:00Z");
        String body = "{\"id\":\"sess-1\",\"revision\":4,\"session\":{"
                + "\"id\":\"sess-1\",\"revision\":4,\"active\":true,"
                + "\"startedAt\":\"2026-12-18T04:15:00Z\","
                + "\"pausedAt\":\"2026-12-18T05:00:30.1234567Z\",\"pausedSeconds\":12,"
                + "\"rest\":{\"status\":\"running\",\"deadlineUtc\":\"2026-12-18T05:01:30Z\",\"durationMs\":90000,\"generation\":\"gen-2\"},"
                + "\"exercises\":[]}}";

        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, now, offset);

        assertEquals(now + 90_000L - offset, result.updated.deadlineMs);
        assertEquals(now - 45 * 60_000L - offset, result.updated.startedAtMs);
        assertEquals(now + 30_123L - offset, result.updated.pausedAtMs);
        assertEquals(12L, result.updated.pausedSeconds);
    }

    @Test
    public void keepsAPausedRestsRemainingTime() {
        RestSnapshot current = baseSnapshot(3);
        String body = "{\"id\":\"sess-1\",\"revision\":4,\"session\":{"
                + "\"id\":\"sess-1\",\"revision\":4,\"active\":true,\"pausedAt\":null,\"pausedSeconds\":0,"
                + "\"rest\":{\"status\":\"paused\",\"deadlineUtc\":null,\"pausedRemainingMs\":42000,\"durationMs\":90000,\"generation\":\"gen-2\"},"
                + "\"exercises\":[]}}";

        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, 1_700_000_000_000L, 0L);

        assertEquals(RestSnapshot.PAUSED, result.updated.status);
        assertEquals(42_000L, result.updated.pausedRemainingMs);
        assertEquals(90_000L, result.updated.totalMs);
    }

    @Test
    public void reportsFinishedWhenTheSessionComesBackClosed() {
        RestSnapshot current = baseSnapshot(4);
        String body = "{\"id\":null,\"revision\":null,\"session\":{\"id\":\"sess-1\",\"revision\":5,\"active\":false,\"exercises\":[]}}";
        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, 1_700_000_000_000L, 0L);
        assertEquals(WorkoutBackgroundSync.Result.Kind.FINISHED, result.kind);
    }

    @Test
    public void measuresTheServerClockLikeThePage() {
        // Sent at 1000, answered at 1300; the server held it 200 ms and its clock reads 5000 ms ahead.
        assertEquals(Long.valueOf(5_000L), WorkoutBackgroundSync.serverOffsetMs("6050 6250", 1_000L, 1_300L));
        assertNull("A slow answer says little", WorkoutBackgroundSync.serverOffsetMs("6050 6250", 1_000L, 4_300L));
        assertNull(WorkoutBackgroundSync.serverOffsetMs(null, 1_000L, 1_300L));
        assertNull(WorkoutBackgroundSync.serverOffsetMs("not a time", 1_000L, 1_300L));
    }

    @Test
    public void theNextQuestionIsTimedFromTheAnswerNotFromBeforeIt() {
        // A busy workout asks again at once, even when the request before it had failed.
        assertEquals(WorkoutBackgroundSync.ACTIVE_NEXT_POLL_MS, WorkoutBackgroundSync.nextPollDelayMs(30_000L, 0, false));
        assertEquals(WorkoutBackgroundSync.QUIET_POLL_MS,
                WorkoutBackgroundSync.nextPollDelayMs(WorkoutBackgroundSync.QUIET_AFTER_MS, 0, false));
    }

    @Test
    public void answersThatAreNeverHeldDoNotTurnIntoAskingFourTimesASecond() {
        assertEquals(WorkoutBackgroundSync.EARLY_RETRY_MS, WorkoutBackgroundSync.nextPollDelayMs(0L, 1, false));
        assertEquals(WorkoutBackgroundSync.EARLY_RETRY_MS,
                WorkoutBackgroundSync.nextPollDelayMs(0L, WorkoutBackgroundSync.EARLY_RETRIES, false));
        assertEquals(WorkoutBackgroundSync.QUIET_POLL_MS,
                WorkoutBackgroundSync.nextPollDelayMs(0L, WorkoutBackgroundSync.EARLY_RETRIES + 1, false));
    }

    @Test
    public void aRunningRestDoesNotWaitAMinuteToSeeAWatchSkip() {
        assertEquals(WorkoutBackgroundSync.ACTIVE_NEXT_POLL_MS,
                WorkoutBackgroundSync.nextPollDelayMs(WorkoutBackgroundSync.QUIET_AFTER_MS, 0, true));
        assertEquals(WorkoutBackgroundSync.REST_FALLBACK_POLL_MS, WorkoutBackgroundSync.nextPollDelayMs(
                WorkoutBackgroundSync.QUIET_AFTER_MS, WorkoutBackgroundSync.EARLY_RETRIES + 1, true));
    }
}
