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
                + "  \"rest\":{\"status\":\"running\",\"deadlineUtc\":\"2026-12-18T05:01:30Z\",\"totalSeconds\":90,\"generation\":\"gen-2\"},"
                + "  \"exercises\":["
                + "    {\"name\":\"Paused Deadlift\",\"sets\":[{\"done\":true,\"loadKg\":120,\"reps\":5}]},"
                + "    {\"name\":\"Barbell Row\",\"sets\":[{\"done\":false,\"loadKg\":80,\"reps\":8}]}"
                + "  ]"
                + "}}";

        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, now);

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
                + "    {\"name\":\"Paused Deadlift\",\"sets\":[{\"done\":true,\"loadKg\":120,\"reps\":5}]}"
                + "  ]"
                + "}}";

        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, now);

        assertEquals(WorkoutBackgroundSync.Result.Kind.UPDATED, result.kind);
        assertNotNull(result.updated);
        assertNull(result.updated.nextUp);
        assertEquals(RestSnapshot.IDLE, result.updated.status);
    }

    @Test
    public void reportsFinishedWhenWatchEndsWorkout() {
        RestSnapshot current = baseSnapshot(4);
        String body = "{\"id\":null,\"revision\":null}";
        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, 1_700_000_000_000L);
        assertEquals(WorkoutBackgroundSync.Result.Kind.FINISHED, result.kind);
    }

    @Test
    public void ignoresStaleOrUnchangedRevision() {
        RestSnapshot current = baseSnapshot(5);
        String body = "{\"id\":\"sess-1\",\"revision\":5}";
        WorkoutBackgroundSync.Result result = WorkoutBackgroundSync.parseRemoteUpdate(current, body, 1_700_000_000_000L);
        assertEquals(WorkoutBackgroundSync.Result.Kind.UNCHANGED, result.kind);
    }
}
