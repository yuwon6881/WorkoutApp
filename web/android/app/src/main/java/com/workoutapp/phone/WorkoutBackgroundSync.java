package com.workoutapp.phone;

import android.net.Uri;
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
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/// Keeps the phone's ongoing workout notification in sync with edits made on the watch while the
/// phone app is in the background and Android has paused the WebView. Holds no wake lock and stops
/// immediately when MainActivity resumes (where useLiveWorkoutSync owns syncing).
final class WorkoutBackgroundSync {
    static final int HOLD_WAIT_SECONDS = 15;
    static final long QUIET_AFTER_MS = 10 * 60_000L;
    static final long ABANDONED_AFTER_MS = 60 * 60_000L;
    static final long QUIET_POLL_MS = 60_000L;
    static final long ACTIVE_NEXT_POLL_MS = 250L;
    private static final int CONNECT_TIMEOUT_MS = 10_000;
    private static final int READ_TIMEOUT_MS = 25_000;
    private static final double LB_PER_KG = 2.20462262185;
    private static final String SERVER_TIME_HEADER = "X-Workout-Time";
    private static final long MAX_ROUND_TRIP_MS = 2_000L;

    interface Callback {
        RestSnapshot currentSnapshot();
        void onRemoteUpdated(RestSnapshot expected, RestSnapshot updated);
        void onRemoteFinished(RestSnapshot expected);
    }

    static final class Result {
        enum Kind { UNCHANGED, UPDATED, FINISHED }
        final Kind kind;
        final RestSnapshot updated;

        private Result(Kind kind, RestSnapshot updated) {
            this.kind = kind;
            this.updated = updated;
        }

        static Result unchanged() { return new Result(Kind.UNCHANGED, null); }
        static Result finished() { return new Result(Kind.FINISHED, null); }
        static Result updated(RestSnapshot snapshot) { return new Result(Kind.UPDATED, snapshot); }
    }

    private final Callback callback;
    private final AtomicBoolean stopped = new AtomicBoolean(false);
    private volatile HttpURLConnection activeConnection;
    private Thread thread;
    // The last good measurement survives a slow answer and a restart of the sync thread.
    private volatile long serverOffsetMs;

    WorkoutBackgroundSync(Callback callback) {
        this.callback = callback;
    }

    synchronized void start() {
        if (thread != null && thread.isAlive()) return;
        stopped.set(false);
        thread = new Thread(this::loop, "WorkoutBgSync");
        thread.setDaemon(true);
        thread.start();
    }

    synchronized void stop() {
        stopped.set(true);
        HttpURLConnection conn = activeConnection;
        if (conn != null) {
            try { conn.disconnect(); } catch (RuntimeException ignored) { }
        }
        if (thread != null) {
            thread.interrupt();
            thread = null;
        }
    }

    private void loop() {
        long lastChangeAt = System.currentTimeMillis();
        int failures = 0;
        while (!stopped.get() && !Thread.currentThread().isInterrupted()) {
            if (MainActivity.isResumed()) break;
            // A paused workout keeps listening: a resume on the watch must reach the notification too.
            RestSnapshot snapshot = callback.currentSnapshot();
            if (snapshot == null || snapshot.origin == null) break;
            long now = System.currentTimeMillis();
            long quietMs = Math.max(0L, now - lastChangeAt);
            if (quietMs >= ABANDONED_AFTER_MS) break;
            boolean hold = quietMs < QUIET_AFTER_MS && failures == 0;
            String cookie = readCookie(snapshot.origin);
            if (cookie == null || cookie.isEmpty()) break;

            try {
                HttpResult response = fetchVersion(snapshot, cookie, hold);
                if (stopped.get() || MainActivity.isResumed()) break;
                if (response.code == 401 || response.code == 403) break;
                if (response.code >= 200 && response.code < 300 && response.body != null) {
                    failures = 0;
                    if (response.serverOffsetMs != null) serverOffsetMs = response.serverOffsetMs;
                    Result parsed = parseRemoteUpdate(snapshot, response.body, System.currentTimeMillis(), serverOffsetMs);
                    if (parsed.kind == Result.Kind.FINISHED) {
                        callback.onRemoteFinished(snapshot);
                        break;
                    }
                    if (parsed.kind == Result.Kind.UPDATED && parsed.updated != null) {
                        lastChangeAt = System.currentTimeMillis();
                        callback.onRemoteUpdated(snapshot, parsed.updated);
                    }
                    sleepQuietly(hold ? ACTIVE_NEXT_POLL_MS : QUIET_POLL_MS);
                } else {
                    failures++;
                    sleepQuietly(backoffMs(failures));
                }
            } catch (IOException | RuntimeException e) {
                if (stopped.get() || Thread.currentThread().isInterrupted()) break;
                failures++;
                sleepQuietly(backoffMs(failures));
            }
        }
    }

    private static long backoffMs(int failures) {
        if (failures <= 1) return 15_000L;
        if (failures == 2) return 30_000L;
        return QUIET_POLL_MS;
    }

    private void sleepQuietly(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }

    private static String readCookie(String origin) {
        try {
            return CookieManager.getInstance().getCookie(origin);
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static final class HttpResult {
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

    private HttpResult fetchVersion(RestSnapshot snapshot, String cookie, boolean hold) throws IOException {
        Uri.Builder uri = Uri.parse(snapshot.origin).buildUpon()
                .path("/api/workouts/active/version")
                .appendQueryParameter("sessionId", snapshot.sessionId)
                .appendQueryParameter("sinceRevision", String.valueOf(snapshot.revision));
        if (hold) uri.appendQueryParameter("wait", String.valueOf(HOLD_WAIT_SECONDS));
        HttpURLConnection conn = (HttpURLConnection) new URL(uri.build().toString()).openConnection();
        activeConnection = conn;
        try {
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
            if (activeConnection == conn) activeConnection = null;
            conn.disconnect();
        }
    }

    /// Parses `/api/workouts/active/version` (`ActiveWorkoutVersion` with its `SessionView`) into a
    /// notification-ready RestSnapshot update. Stored workout times are server time; the snapshot runs
    /// on this device's clock, so they move by [serverOffsetMs] here, at that border, as the page does.
    static Result parseRemoteUpdate(RestSnapshot current, String body, long now, long serverOffsetMs) {
        if (current == null || body == null || body.isEmpty()) return Result.unchanged();
        try {
            JSONObject root = new JSONObject(body);
            String activeId = root.isNull("id") ? null : root.optString("id", null);
            JSONObject session = root.optJSONObject("session");
            if (session == null) {
                if (activeId == null || !activeId.equals(current.sessionId)) return Result.finished();
                return Result.unchanged();
            }
            if (!session.optBoolean("active", true)) return Result.finished();
            int nextRevision = session.optInt("revision", current.revision);
            if (nextRevision <= current.revision) return Result.unchanged();

            long pausedAtServerMs = parseIsoUtcMs(session.isNull("pausedAt") ? null : session.optString("pausedAt", null));
            long pausedAtMs = pausedAtServerMs > 0 ? pausedAtServerMs - serverOffsetMs : 0L;
            long pausedSeconds = session.optLong("pausedSeconds", current.pausedSeconds);

            String restStatus = RestSnapshot.IDLE;
            String restGeneration = "";
            long restDeadlineMs = 0;
            long restPausedRemainingMs = 0;
            long restTotalMs = 0;
            JSONObject rest = session.optJSONObject("rest");
            if (rest != null) {
                String rawStatus = rest.optString("status", RestSnapshot.IDLE);
                restGeneration = rest.optString("generation", "");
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

            String nextUp = computeNextUp(session.optJSONArray("exercises"), current.unit);
            RestSnapshot updated = current.withRemoteState(
                    restGeneration, restStatus, restDeadlineMs, restPausedRemainingMs, restTotalMs,
                    pausedAtMs, pausedSeconds, nextUp, nextRevision);
            return Result.updated(updated);
        } catch (JSONException e) {
            return Result.unchanged();
        }
    }

    static String computeNextUp(JSONArray exercises, String unit) {
        if (exercises == null) return null;
        for (int i = 0; i < exercises.length(); i++) {
            JSONObject ex = exercises.optJSONObject(i);
            if (ex == null) continue;
            JSONArray sets = ex.optJSONArray("sets");
            if (sets == null) continue;
            int working = 0;
            int warmups = 0;
            for (int j = 0; j < sets.length(); j++) {
                JSONObject set = sets.optJSONObject(j);
                if (set == null) continue;
                boolean warmup = set.optBoolean("warmup", false);
                if (warmup) warmups++; else working++;
                if (!set.optBoolean("done", false)) {
                    String name = ex.optString("name", "").trim();
                    if (name.isEmpty()) return null;
                    String setLabel = warmup ? ("warm-up " + warmups) : ("set " + working);
                    String summary = formatSetSummary(set, unit);
                    return summary == null
                            ? name + " \u00b7 " + setLabel
                            : name + " \u00b7 " + setLabel + " \u00b7 " + summary;
                }
            }
        }
        return null;
    }

    private static String formatSetSummary(JSONObject set, String unit) {
        double loadKg = set.isNull("weightKg") ? Double.NaN : set.optDouble("weightKg", Double.NaN);
        int reps = set.isNull("reps") ? -1 : set.optInt("reps", -1);
        int durationSec = set.isNull("durationSeconds") ? -1 : set.optInt("durationSeconds", -1);
        boolean hasLoad = !Double.isNaN(loadKg) && loadKg > 0;
        String loadPart = null;
        if (hasLoad) {
            double value = "lb".equals(unit) ? Math.round(loadKg * LB_PER_KG * 2.0) / 2.0 : loadKg;
            String formatted = value == Math.rint(value)
                    ? String.valueOf((long) value)
                    : String.format(Locale.ROOT, "%.2f", value).replaceAll("0+$", "").replaceAll("\\.$", "");
            loadPart = formatted + " " + ("lb".equals(unit) ? "lb" : "kg");
        }
        if (loadPart != null && reps > 0) return loadPart + " \u00d7 " + reps;
        if (loadPart != null && durationSec > 0) return loadPart + " \u00b7 " + durationSec + "s";
        if (loadPart != null) return loadPart;
        if (reps > 0) return reps + " reps";
        if (durationSec > 0) return durationSec + "s";
        return null;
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
