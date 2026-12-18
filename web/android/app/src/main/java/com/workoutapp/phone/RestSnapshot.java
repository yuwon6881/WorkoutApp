package com.workoutapp.phone;

import org.json.JSONException;
import org.json.JSONObject;

/// The one workout and rest state every native part reads: the service, the deadline alarm, the
/// boot receiver, and the notification. The web app writes it whole, so a late or repeated write
/// can only restate an intent, and `epoch`/`sequence` let the store refuse one that is older.
final class RestSnapshot {
    static final String RUNNING = "running";
    static final String PAUSED = "paused";
    static final String IDLE = "idle";

    final String sessionId;
    final String generation;
    final String status;
    final long deadlineMs;
    final long pausedRemainingMs;
    final long startedAtMs;
    final long pausedAtMs;
    final long pausedSeconds;
    final boolean alert;
    final boolean sound;
    final boolean vibrate;
    final String epoch;
    final long sequence;
    // The rest's whole length, so the notification can show how much of it has passed; 0 when unknown.
    final long totalMs;
    // The next set to do, for the unlocked notification only; the lock screen never shows it.
    final String nextUp;
    // Origin, server revision, and weight unit for native background sync while WebView is paused.
    final String origin;
    final int revision;
    final String unit;

    RestSnapshot(String sessionId, String generation, String status, long deadlineMs, long pausedRemainingMs,
                 long startedAtMs, long pausedAtMs, long pausedSeconds, boolean alert, boolean sound,
                 boolean vibrate, String epoch, long sequence) {
        this(sessionId, generation, status, deadlineMs, pausedRemainingMs, startedAtMs, pausedAtMs, pausedSeconds,
                alert, sound, vibrate, epoch, sequence, 0, null, null, 0, "kg");
    }

    RestSnapshot(String sessionId, String generation, String status, long deadlineMs, long pausedRemainingMs,
                 long startedAtMs, long pausedAtMs, long pausedSeconds, boolean alert, boolean sound,
                 boolean vibrate, String epoch, long sequence, long totalMs, String nextUp) {
        this(sessionId, generation, status, deadlineMs, pausedRemainingMs, startedAtMs, pausedAtMs, pausedSeconds,
                alert, sound, vibrate, epoch, sequence, totalMs, nextUp, null, 0, "kg");
    }

    RestSnapshot(String sessionId, String generation, String status, long deadlineMs, long pausedRemainingMs,
                 long startedAtMs, long pausedAtMs, long pausedSeconds, boolean alert, boolean sound,
                 boolean vibrate, String epoch, long sequence, long totalMs, String nextUp,
                 String origin, int revision, String unit) {
        this.sessionId = sessionId;
        this.generation = generation == null ? "" : generation;
        this.status = RUNNING.equals(status) || PAUSED.equals(status) ? status : IDLE;
        this.deadlineMs = deadlineMs;
        this.pausedRemainingMs = pausedRemainingMs;
        this.startedAtMs = startedAtMs;
        this.pausedAtMs = pausedAtMs;
        this.pausedSeconds = pausedSeconds;
        this.alert = alert;
        this.sound = sound;
        this.vibrate = vibrate;
        this.epoch = epoch == null ? "" : epoch;
        this.sequence = sequence;
        this.totalMs = Math.max(0, totalMs);
        this.nextUp = nextUp == null || nextUp.isEmpty() ? null : nextUp;
        this.origin = origin == null || origin.isEmpty() ? null : origin;
        this.revision = Math.max(0, revision);
        this.unit = "lb".equals(unit) ? "lb" : "kg";
    }

    /// The same workout with a different rest. Epoch and sequence are kept, so the page's next
    /// write still supersedes a change made here.
    RestSnapshot withRest(String restStatus, long restDeadlineMs, long restPausedRemainingMs, long restTotalMs) {
        return new RestSnapshot(sessionId, generation, restStatus, restDeadlineMs, restPausedRemainingMs, startedAtMs,
                pausedAtMs, pausedSeconds, alert, sound, vibrate, epoch, sequence, restTotalMs, nextUp,
                origin, revision, unit);
    }

    boolean isRunning() {
        return RUNNING.equals(status) && deadlineMs > 0;
    }

    RestSnapshot withGeneration(String value) {
        return new RestSnapshot(sessionId, value, status, deadlineMs, pausedRemainingMs, startedAtMs,
                pausedAtMs, pausedSeconds, alert, sound, vibrate, epoch, sequence, totalMs, nextUp,
                origin, revision, unit);
    }

    /// Updates notification-visible state from a remote device (e.g. the watch) while keeping the
    /// page's epoch/sequence so the next WebView write cleanly supersedes it.
    RestSnapshot withRemoteState(String restGeneration, String restStatus, long restDeadlineMs,
                                 long restPausedRemainingMs, long restTotalMs, long nextPausedAtMs,
                                 long nextPausedSeconds, String updatedNextUp, int nextRevision, long nextStartedAtMs) {
        return new RestSnapshot(sessionId, restGeneration, restStatus, restDeadlineMs, restPausedRemainingMs,
                nextStartedAtMs, nextPausedAtMs, nextPausedSeconds, alert, sound, vibrate, epoch, sequence,
                restTotalMs, updatedNextUp, origin, nextRevision, unit);
    }

    /// The same snapshot, taken as already holding [value]: what background sync last read.
    RestSnapshot withRevision(int value) {
        if (value == revision) return this;
        return new RestSnapshot(sessionId, generation, status, deadlineMs, pausedRemainingMs, startedAtMs,
                pausedAtMs, pausedSeconds, alert, sound, vibrate, epoch, sequence, totalMs, nextUp,
                origin, value, unit);
    }

    boolean isPaused() {
        return PAUSED.equals(status) && pausedRemainingMs > 0;
    }

    boolean isWorkoutPaused() {
        return !isRunning() && (pausedAtMs > 0 || isPaused());
    }

    boolean isCurrent(String session, String restGeneration) {
        return sessionId != null && sessionId.equals(session) && !generation.isEmpty() && generation.equals(restGeneration);
    }

    /// A write from the same page must be newer than the last one; a new page (a reload or a new
    /// launch) starts a new epoch and always restates the workout.
    boolean supersedes(RestSnapshot previous) {
        return previous == null || !epoch.equals(previous.epoch) || sequence > previous.sequence;
    }

    String toJson() {
        try {
            return new JSONObject()
                    .put("sessionId", sessionId)
                    .put("generation", generation)
                    .put("status", status)
                    .put("deadlineMs", deadlineMs)
                    .put("pausedRemainingMs", pausedRemainingMs)
                    .put("startedAtMs", startedAtMs)
                    .put("pausedAtMs", pausedAtMs)
                    .put("pausedSeconds", pausedSeconds)
                    .put("alert", alert)
                    .put("sound", sound)
                    .put("vibrate", vibrate)
                    .put("epoch", epoch)
                    .put("sequence", sequence)
                    .put("totalMs", totalMs)
                    .put("nextUp", nextUp == null ? JSONObject.NULL : nextUp)
                    .put("origin", origin == null ? JSONObject.NULL : origin)
                    .put("revision", revision)
                    .put("unit", unit)
                    .toString();
        } catch (JSONException e) {
            return null;
        }
    }

    static RestSnapshot fromJson(String json) {
        if (json == null) return null;
        try {
            JSONObject o = new JSONObject(json);
            String sessionId = o.optString("sessionId", "");
            if (sessionId.isEmpty()) return null;
            return new RestSnapshot(sessionId, o.optString("generation", ""), o.optString("status", IDLE),
                    o.optLong("deadlineMs", 0), o.optLong("pausedRemainingMs", 0), o.optLong("startedAtMs", 0),
                    o.optLong("pausedAtMs", 0), o.optLong("pausedSeconds", 0), o.optBoolean("alert", false),
                    o.optBoolean("sound", true), o.optBoolean("vibrate", false), o.optString("epoch", ""),
                    o.optLong("sequence", 0), o.optLong("totalMs", 0),
                    o.isNull("nextUp") ? null : o.optString("nextUp", null),
                    o.isNull("origin") ? null : o.optString("origin", null),
                    o.optInt("revision", 0),
                    o.optString("unit", "kg"));
        } catch (JSONException e) {
            return null;
        }
    }
}
