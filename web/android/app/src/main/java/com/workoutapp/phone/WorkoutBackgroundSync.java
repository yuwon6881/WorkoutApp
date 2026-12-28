package com.workoutapp.phone;

import android.net.Uri;
import android.os.SystemClock;
import android.webkit.CookieManager;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONException;
import org.json.JSONObject;

/// Keeps the phone's ongoing workout notification in sync with edits made on the watch while the
/// phone app is in the background and Android has paused the WebView. Holds no wake lock and stops
/// immediately when MainActivity resumes (where useLiveWorkoutSync owns syncing). A workout nobody has
/// changed for an hour is only asked about when the screen comes on, so one left open overnight does not
/// keep the server up, and one finished elsewhere meanwhile still leaves the screen it is looked at on.
class WorkoutBackgroundSync {
    static final int HOLD_WAIT_SECONDS = 15;
    static final long QUIET_AFTER_MS = 10 * 60_000L;
    static final long ABANDONED_AFTER_MS = 60 * 60_000L;
    static final long QUIET_POLL_MS = 60_000L;
    static final long ACTIVE_NEXT_POLL_MS = 250L;
    // As the page's live sync (`useLiveWorkoutSync.ts`): an answer sooner than this was not held.
    static final long EARLY_ANSWER_MS = 1_000L;
    static final long EARLY_RETRY_MS = 300L;
    static final int EARLY_RETRIES = 5;
    static final long REST_FALLBACK_POLL_MS = 5_000L;
    /// How long an answer about a forgotten workout stands before the screen coming on asks again.
    static final long LOOK_AGAIN_MS = 2 * 60_000L;
    /// Below this the question just answered is not worth repeating because the screen came on.
    private static final long NUDGE_AFTER_MS = 5_000L;
    private static final long FINISH_RECHECK_MS = 2_000L;
    private static final int CONNECT_TIMEOUT_MS = 10_000;
    private static final int READ_TIMEOUT_MS = 25_000;
    private static final String SERVER_TIME_HEADER = "X-Workout-Time";
    private static final long MAX_ROUND_TRIP_MS = 2_000L;

    interface Callback {
        RestSnapshot currentSnapshot();
        /// The page's recovery record for this workout, or null.
        String pageRecovery(String sessionId);
        void onRemoteUpdated(RestSnapshot expected, RestSnapshot updated);
        void onRemoteFinished(RestSnapshot expected);
    }

    static final class Result {
        enum Kind { UNCHANGED, UPDATED, FINISHED }
        final Kind kind;
        final RestSnapshot updated;
        final RemoteNextUp.Focus focus;

        private Result(Kind kind, RestSnapshot updated, RemoteNextUp.Focus focus) {
            this.kind = kind;
            this.updated = updated;
            this.focus = focus;
        }

        static Result unchanged() { return new Result(Kind.UNCHANGED, null, RemoteNextUp.Focus.NONE); }
        static Result finished() { return new Result(Kind.FINISHED, null, RemoteNextUp.Focus.NONE); }
        static Result updated(RestSnapshot snapshot, RemoteNextUp.Focus focus) { return new Result(Kind.UPDATED, snapshot, focus); }
    }

    private final Callback callback;
    private HttpURLConnection activeConnection;
    private Thread thread;
    // Each run has its own flag: a stopped run still blocked in a read must never see a later start as its own.
    private AtomicBoolean running;
    // The last good measurement survives a slow answer and a restart of the sync thread.
    private volatile long serverOffsetMs;
    private volatile long answeredAtMs = Long.MIN_VALUE / 2;
    private final Object nap = new Object();
    private boolean nudged;

    WorkoutBackgroundSync(Callback callback) {
        this.callback = callback;
    }

    synchronized void start() {
        if (!isFollowing()) begin(false);
    }

    /// The screen came on. A follow that is between two questions asks now, since the wait it is in may
    /// have slept with the phone; one that had given the workout up asks once more, and takes it up again
    /// if something changed.
    synchronized void look() {
        long sinceAnswerMs = SystemClock.elapsedRealtime() - answeredAtMs;
        if (isFollowing()) {
            if (sinceAnswerMs >= NUDGE_AFTER_MS) nudge();
        } else if (sinceAnswerMs >= LOOK_AGAIN_MS) begin(true);
    }

    private void begin(boolean oneLook) {
        AtomicBoolean run = new AtomicBoolean(true);
        running = run;
        thread = new Thread(() -> loop(run, oneLook), "WorkoutBgSync");
        thread.setDaemon(true);
        thread.start();
    }

    synchronized void stop() {
        if (running != null) running.set(false);
        running = null;
        HttpURLConnection conn = activeConnection;
        activeConnection = null;
        if (conn != null) {
            try { conn.disconnect(); } catch (RuntimeException ignored) { }
        }
        if (thread != null) {
            thread.interrupt();
            thread = null;
        }
    }

    private void loop(AtomicBoolean run, boolean oneLook) {
        long lastChangeAt = SystemClock.elapsedRealtime() - (oneLook ? ABANDONED_AFTER_MS : 0);
        boolean lookLeft = oneLook;
        int failures = 0;
        // What this run has already read, so an answer the store could not take is not asked for again at once.
        RestSnapshot previous = null;
        int seenRevision = 0;
        int earlyAnswers = 0;
        RemoteNextUp.Focus focus = RemoteNextUp.Focus.NONE;
        while (run.get() && !Thread.currentThread().isInterrupted()) {
            if (MainActivity.isResumed()) break;
            // A paused workout keeps listening: a resume on the watch must reach the notification too.
            RestSnapshot snapshot = callback.currentSnapshot();
            if (snapshot == null || snapshot.origin == null) break;
            long now = SystemClock.elapsedRealtime();
            if (previous == null || !snapshot.sessionId.equals(previous.sessionId)) {
                failures = 0;
                earlyAnswers = 0;
                seenRevision = 0;
                focus = RemoteNextUp.fromPage(callback.pageRecovery(snapshot.sessionId));
                if (previous != null) lastChangeAt = now;
            } else if (snapshot.supersedes(previous)) {
                // A page write can reject an in-flight native update. Ask against the new baseline.
                seenRevision = 0;
                if (snapshot.revision > previous.revision) lastChangeAt = now;
            }
            previous = snapshot;
            long quietMs = now - lastChangeAt;
            boolean resting = LiveUpdateNotificationAdapter.isResting(snapshot, System.currentTimeMillis());
            if (quietMs >= ABANDONED_AFTER_MS && !resting) {
                if (!lookLeft) break;
                lookLeft = false;
            }
            boolean hold = (quietMs < QUIET_AFTER_MS || resting) && failures == 0;

            try {
                int since = Math.max(snapshot.revision, seenRevision);
                long askedAt = SystemClock.elapsedRealtime();
                HttpResult response = ask(run, snapshot, since, hold);
                if (response == null) break;
                if (!run.get() || MainActivity.isResumed()) break;
                answeredAtMs = SystemClock.elapsedRealtime();
                if (response.code == 401 || response.code == 403) break;
                if (response.code >= 200 && response.code < 300 && response.body != null) {
                    failures = 0;
                    if (response.serverOffsetMs != null) serverOffsetMs = response.serverOffsetMs;
                    Result parsed = parseRemoteUpdate(snapshot.withRevision(since), response.body,
                            System.currentTimeMillis(), serverOffsetMs, focus);
                    if (parsed.kind == Result.Kind.FINISHED) {
                        // The service clears the snapshot, which ends this loop at the next pass. If the page
                        // wrote in the meantime the finish was declined, so look again rather than stop.
                        callback.onRemoteFinished(snapshot);
                        sleepQuietly(FINISH_RECHECK_MS);
                        continue;
                    }
                    long answeredAt = SystemClock.elapsedRealtime();
                    if (parsed.kind == Result.Kind.UPDATED && parsed.updated != null) {
                        lastChangeAt = answeredAt;
                        seenRevision = parsed.updated.revision;
                        focus = parsed.focus;
                        earlyAnswers = 0;
                        callback.onRemoteUpdated(snapshot, parsed.updated);
                        resting = LiveUpdateNotificationAdapter.isResting(parsed.updated, System.currentTimeMillis());
                    } else if (hold) {
                        earlyAnswers = answeredAt - askedAt < EARLY_ANSWER_MS
                                ? Math.min(earlyAnswers + 1, EARLY_RETRIES + 1) : 0;
                    }
                    sleepQuietly(nextPollDelayMs(answeredAt - lastChangeAt, earlyAnswers, resting));
                } else {
                    failures++;
                    sleepQuietly(backoffMs(failures));
                }
            } catch (IOException | RuntimeException e) {
                if (!run.get() || Thread.currentThread().isInterrupted()) break;
                failures++;
                sleepQuietly(backoffMs(failures));
            }
        }
    }

    /// The pause before the next question after an answer. Decided after it, not before, so a failure
    /// earlier in the run does not leave a busy workout on the slow minute. An answer that came back at
    /// once, again and again, was not held: something between here and the server does not hold, and
    /// asking four times a second for it is not worth the battery.
    static long nextPollDelayMs(long quietMs, int earlyAnswers, boolean resting) {
        if (earlyAnswers > EARLY_RETRIES) return resting ? REST_FALLBACK_POLL_MS : QUIET_POLL_MS;
        if (!resting && quietMs >= QUIET_AFTER_MS) return QUIET_POLL_MS;
        return earlyAnswers > 0 ? EARLY_RETRY_MS : ACTIVE_NEXT_POLL_MS;
    }

    private static long backoffMs(int failures) {
        if (failures <= 1) return 15_000L;
        if (failures == 2) return 30_000L;
        return QUIET_POLL_MS;
    }

    private void sleepQuietly(long ms) {
        synchronized (nap) {
            nudged = false;
            long until = System.nanoTime() + ms * 1_000_000L;
            try {
                for (long left = ms; left > 0 && !nudged; left = (until - System.nanoTime()) / 1_000_000L) nap.wait(left);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private void nudge() {
        synchronized (nap) {
            nudged = true;
            nap.notifyAll();
        }
    }

    private static String readCookie(String origin) {
        try {
            return CookieManager.getInstance().getCookie(origin);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /// One question to the server; null when nobody is signed in to ask it.
    HttpResult ask(AtomicBoolean run, RestSnapshot snapshot, int sinceRevision, boolean hold) throws IOException {
        String cookie = readCookie(snapshot.origin);
        return cookie == null || cookie.isEmpty() ? null : fetchVersion(run, snapshot, sinceRevision, cookie, hold);
    }

    synchronized boolean isFollowing() {
        return thread != null && thread.isAlive();
    }

    static final class HttpResult {
        final int code;
        final String body;
        final Long serverOffsetMs;
        HttpResult(int code, String body, Long serverOffsetMs) {
            this.code = code;
            this.body = body;
            this.serverOffsetMs = serverOffsetMs;
        }
    }

    /// How far the server's clock is ahead of this device's, from one answer's `X-Workout-Time`
    /// ("arrived left", server milliseconds), as `web/src/lib/serverClock.ts` measures it. Null when
    /// the header is missing or the network part of the round trip was too slow to say much.
    static Long serverOffsetMs(String header, long sentMs, long receivedMs) {
        if (header == null) return null;
        String[] parts = header.trim().split(" ");
        if (parts.length != 2) return null;
        long arrived;
        long left;
        try {
            arrived = Long.parseLong(parts[0]);
            left = Long.parseLong(parts[1]);
        } catch (NumberFormatException e) {
            return null;
        }
        long roundTripMs = receivedMs - sentMs - (left - arrived);
        if (roundTripMs < 0 || roundTripMs > MAX_ROUND_TRIP_MS) return null;
        return Math.round(((arrived - sentMs) + (left - receivedMs)) / 2.0);
    }

    private HttpResult fetchVersion(AtomicBoolean run, RestSnapshot snapshot, int sinceRevision, String cookie,
                                    boolean hold) throws IOException {
        Uri.Builder uri = Uri.parse(snapshot.origin).buildUpon()
                .path("/api/workouts/active/version")
                .appendQueryParameter("sessionId", snapshot.sessionId)
                .appendQueryParameter("sinceRevision", String.valueOf(sinceRevision));
        if (hold) uri.appendQueryParameter("wait", String.valueOf(HOLD_WAIT_SECONDS));
        HttpURLConnection conn = (HttpURLConnection) new URL(uri.build().toString()).openConnection();
        try {
            synchronized (this) {
                if (running != run || !run.get()) throw new IOException("Background sync stopped");
                activeConnection = conn;
            }
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setUseCaches(false);
            conn.setRequestProperty("Cookie", cookie);
            conn.setRequestProperty("X-Workout-Request", "1");
            conn.setRequestProperty("Accept", "application/json");
            long sentMs = System.currentTimeMillis();
            int code = conn.getResponseCode();
            Long offset = serverOffsetMs(conn.getHeaderField(SERVER_TIME_HEADER), sentMs, System.currentTimeMillis());
            if (code < 200 || code >= 300) return new HttpResult(code, null, offset);
            try (InputStream in = conn.getInputStream();
                 BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) sb.append(line);
                return new HttpResult(code, sb.toString(), offset);
            }
        } finally {
            synchronized (this) {
                if (activeConnection == conn) activeConnection = null;
            }
            conn.disconnect();
        }
    }

    /// Parses `/api/workouts/active/version` (`ActiveWorkoutVersion` with its `SessionView`) into a
    /// notification-ready RestSnapshot update. Stored workout times are server time; the snapshot runs
    /// on this device's clock, so they move by [serverOffsetMs] here, at that border, as the page does.
    static Result parseRemoteUpdate(RestSnapshot current, String body, long now, long serverOffsetMs) {
        return parseRemoteUpdate(current, body, now, serverOffsetMs, RemoteNextUp.Focus.NONE);
    }

    static Result parseRemoteUpdate(RestSnapshot current, String body, long now, long serverOffsetMs,
                                    RemoteNextUp.Focus focus) {
        if (current == null || body == null || body.isEmpty()) return Result.unchanged();
        try {
            JSONObject root = new JSONObject(body);
            if (!root.has("id")) return Result.unchanged();
            String activeId = root.isNull("id") ? null : root.optString("id", null);
            if (!current.sessionId.equals(activeId)) return Result.finished();
            JSONObject session = root.optJSONObject("session");
            if (session == null || !current.sessionId.equals(session.optString("id", ""))) return Result.unchanged();
            if (!session.optBoolean("active", true)) return Result.finished();
            int nextRevision = session.optInt("revision", current.revision);
            if (nextRevision <= current.revision) return Result.unchanged();

            long pausedAtServerMs = parseIsoUtcMs(session.isNull("pausedAt") ? null : session.optString("pausedAt", null));
            long pausedAtMs = pausedAtServerMs > 0 ? pausedAtServerMs - serverOffsetMs : 0L;
            long pausedSeconds = session.optLong("pausedSeconds", current.pausedSeconds);
            long startedAtServerMs = parseIsoUtcMs(session.optString("startedAt", null));
            long startedAtMs = startedAtServerMs > 0 ? startedAtServerMs - serverOffsetMs : current.startedAtMs;

            String restStatus = RestSnapshot.IDLE;
            String restGeneration = "";
            long restDeadlineMs = 0;
            long restPausedRemainingMs = 0;
            long restTotalMs = 0;
            JSONObject rest = session.optJSONObject("rest");
            if (rest != null) {
                String rawStatus = rest.optString("status", RestSnapshot.IDLE);
                // A skipped rest has a null generation, which optString would hand back as the text "null".
                restGeneration = rest.isNull("generation") ? "" : rest.optString("generation", "");
                restTotalMs = rest.isNull("durationMs") ? 0L : Math.max(0L, rest.optLong("durationMs", 0));
                if (RestSnapshot.RUNNING.equals(rawStatus)) {
                    long deadlineServerMs = parseIsoUtcMs(rest.isNull("deadlineUtc") ? null : rest.optString("deadlineUtc", null));
                    long deadline = deadlineServerMs > 0 ? deadlineServerMs - serverOffsetMs : 0L;
                    if (deadline > now) {
                        restStatus = RestSnapshot.RUNNING;
                        restDeadlineMs = deadline;
                    }
                } else if (RestSnapshot.PAUSED.equals(rawStatus)) {
                    long remainingMs = rest.isNull("pausedRemainingMs") ? 0L : rest.optLong("pausedRemainingMs", 0);
                    if (remainingMs > 0) {
                        restStatus = RestSnapshot.PAUSED;
                        restPausedRemainingMs = remainingMs;
                    }
                }
                if (RestSnapshot.IDLE.equals(restStatus)) restTotalMs = 0L;
            }

            RemoteNextUp.Choice next = RemoteNextUp.choose(session.optJSONArray("exercises"), current.unit, focus);
            RestSnapshot updated = current.withRemoteState(
                    restGeneration, restStatus, restDeadlineMs, restPausedRemainingMs, restTotalMs,
                    pausedAtMs, pausedSeconds, next.text, nextRevision, startedAtMs);
            return Result.updated(updated, next.focus);
        } catch (JSONException e) {
            return Result.unchanged();
        }
    }

    static long parseIsoUtcMs(String iso) {
        if (iso == null || iso.isEmpty()) return 0L;
        String normalized = iso.trim();
        // Trim fractional seconds to milliseconds if present (e.g. .1234567Z -> .123Z).
        int dot = normalized.indexOf('.');
        int z = normalized.indexOf('Z', Math.max(0, dot));
        if (dot > 0 && z > dot) {
            String frac = normalized.substring(dot + 1, z);
            if (frac.length() > 3) frac = frac.substring(0, 3);
            while (frac.length() < 3) frac = frac + "0";
            normalized = normalized.substring(0, dot + 1) + frac + "Z";
        }
        String[] patterns = { "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'" };
        for (String pattern : patterns) {
            SimpleDateFormat fmt = new SimpleDateFormat(pattern, Locale.ROOT);
            fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
            fmt.setLenient(false);
            try {
                Date parsed = fmt.parse(normalized);
                if (parsed != null) return parsed.getTime();
            } catch (ParseException ignored) { }
        }
        return 0L;
    }
}
