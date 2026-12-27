package com.workoutapp.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowSystemClock;

/// A workout left open and forgotten is no longer followed. The screen coming on asks about it once, so
/// one that was finished on the watch or the web does not stay in the island or on the rear display.
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class WorkoutBackgroundLookTest {
    private static final String UNCHANGED = "{\"id\":\"sess-1\",\"revision\":4}";
    private static final String GONE = "{\"id\":null,\"revision\":null}";
    private static final String CHANGED = "{\"id\":\"sess-1\",\"revision\":5,\"session\":{"
            + "\"id\":\"sess-1\",\"revision\":5,\"active\":true,\"exercises\":[]}}";

    private final AtomicReference<RestSnapshot> stored = new AtomicReference<>(new RestSnapshot(
            "sess-1", "", RestSnapshot.IDLE, 0L, 0L, 1_700_000_000_000L, 0L, 0L, true, true, true,
            "epoch-1", 4L, 0L, null, "https://workout.example", 4, "kg"));
    private final AtomicInteger asked = new AtomicInteger();
    private final AtomicBoolean held = new AtomicBoolean();
    private volatile String answer = UNCHANGED;

    private final WorkoutBackgroundSync sync = new WorkoutBackgroundSync(new WorkoutBackgroundSync.Callback() {
        @Override public RestSnapshot currentSnapshot() { return stored.get(); }
        @Override public String pageRecovery(String sessionId) { return null; }
        @Override public void onRemoteUpdated(RestSnapshot expected, RestSnapshot updated) {
            answer = UNCHANGED.replace("4", "5");
            stored.set(updated);
        }
        @Override public void onRemoteFinished(RestSnapshot expected) { stored.set(null); }
    }) {
        @Override HttpResult ask(AtomicBoolean run, RestSnapshot snapshot, int sinceRevision, boolean hold) {
            held.set(hold);
            asked.incrementAndGet();
            return new HttpResult(200, answer, null);
        }
    };

    @After public void tearDown() {
        sync.stop();
    }

    private static void eventually(String what, BooleanSupplier condition) throws InterruptedException {
        for (int tries = 0; tries < 500; tries++) {
            if (condition.getAsBoolean()) return;
            Thread.sleep(20);
        }
        assertTrue(what, condition.getAsBoolean());
    }

    /// The answer has been dealt with and the follow is waiting, or over.
    private void settled(int answers) throws InterruptedException {
        eventually("asked " + answers + " times", () -> asked.get() == answers);
        Thread.sleep(200);
        assertEquals(answers, asked.get());
    }

    @Test public void theScreenComingOnClearsAWorkoutFinishedElsewhere() throws Exception {
        answer = GONE;
        sync.look();
        eventually("the finished workout is let go", () -> stored.get() == null);
        assertEquals(1, asked.get());
        assertFalse("A forgotten workout never keeps the server waiting on it", held.get());
    }

    @Test public void aForgottenWorkoutIsAskedAboutOnceAndNotAtEveryGlance() throws Exception {
        sync.look();
        settled(1);
        ShadowSystemClock.advanceBy(Duration.ofSeconds(10));
        sync.look();
        eventually("one look ends by itself", () -> !sync.isFollowing());
        sync.look();
        settled(1);

        ShadowSystemClock.advanceBy(Duration.ofMillis(WorkoutBackgroundSync.LOOK_AGAIN_MS));
        sync.look();
        settled(2);
    }

    @Test public void aChangeFoundByALookIsFollowedAgain() throws Exception {
        answer = CHANGED;
        sync.look();
        eventually("the change is taken in", () -> stored.get().revision == 5);
        eventually("it is followed closely again", () -> asked.get() >= 2 && held.get());
    }
}
