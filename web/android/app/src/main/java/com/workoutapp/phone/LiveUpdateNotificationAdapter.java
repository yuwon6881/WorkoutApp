package com.workoutapp.phone;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/// The ongoing workout notification: elapsed time while training, the rest countdown while
/// resting, and a paused state, all counted by the system chronometer rather than by the page.
/// While a rest runs it carries −30 s, +30 s, and Skip buttons and a bar showing how much of the
/// rest has passed. The upcoming set named during a rest appears only in the private version; the
/// version Android shows on a locked screen that hides sensitive content names no set except the
/// one offered for Log set, which must be readable to be logged there. On Android versions with Live
/// Updates it asks to be promoted; where promotion is unavailable or the user turned it off, it
/// stays a standard ongoing notification. HyperOS draws a promoted notification in its Super
/// Island, so there the notification carries a short text the island can show.
final class LiveUpdateNotificationAdapter {
    private static final long MINUTE_MS = 60_000L;
    private static final long SECOND_MS = 1000L;
    private static final int REQUEST_SHORTEN = RestAlerts.NOTIFICATION_ID_ONGOING + 10;
    private static final int REQUEST_EXTEND = RestAlerts.NOTIFICATION_ID_ONGOING + 11;
    private static final int REQUEST_SKIP = RestAlerts.NOTIFICATION_ID_ONGOING + 12;
    private static final int REQUEST_OPEN_WORKOUT = RestAlerts.NOTIFICATION_ID_ONGOING + 13;

    private LiveUpdateNotificationAdapter() {}

    static boolean supportsPromotion() {
        return Build.VERSION.SDK_INT >= 36;
    }

    static boolean canPromote(Context context) {
        if (!supportsPromotion()) return false;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        return manager != null && manager.canPostPromotedNotifications();
    }

    static Notification build(Context context, RestSnapshot snapshot) {
        return build(context, snapshot, System.currentTimeMillis());
    }

    static Notification build(Context context, RestSnapshot snapshot, long now) {
        PendingIntent extendRest = resting(snapshot, now)
                ? RestActionReceiver.intent(context, RestAction.EXTEND, snapshot, REQUEST_EXTEND)
                : null;
        NotificationSetLogging.Card setCard = NotificationSetLogging.offer(snapshot, now);
        PendingIntent logSet = setCard == null ? null : setCard.intent(context);
        NotificationCompat.Builder builder = create(context, snapshot, now, true, extendRest, setCard, logSet);
        if (snapshot != null && snapshot.nextUp != null) {
            NotificationCompat.Builder publicBuilder = create(context, snapshot, now, false, extendRest, setCard, logSet);
            builder.setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setPublicVersion(publicBuilder.build());
        }
        return builder.build();
    }

    /// How long until the notification must be redrawn, or 0 when the system keeps it current: a
    /// running rest every second, because some surfaces (the Xiaomi rear display) render neither
    /// the chronometer nor the action buttons, so the seconds left ride in the title and text;
    /// and on HyperOS the island's elapsed minutes at each new minute.
    static long refreshDelayMs(Context context, RestSnapshot snapshot, long now) {
        if (resting(snapshot, now)) {
            // Redraw just after each whole second turns over, so the shown second is never stale.
            long untilNextSecond = (snapshot.deadlineMs - now) % SECOND_MS;
            return untilNextSecond == 0 ? SECOND_MS : untilNextSecond + 20;
        }
        long start = trainingStart(snapshot, now);
        if (start <= 0 || !compactIsland(context)) return 0;
        long elapsed = Math.max(0L, now - start);
        return MINUTE_MS - elapsed % MINUTE_MS;
    }

    /// HyperOS draws a promoted notification's title in the Super Island when it has no short
    /// text, and does not draw the chronometer there, so "Workout in progress" filled the island.
    /// Stock Android shows the ticking chronometer in its chip, which a short text would replace.
    /// HyperOS reports its notification protocol (1 to 3) in this setting; other phones have none.
    static boolean compactIsland(Context context) {
        try {
            return Settings.System.getInt(context.getContentResolver(), "notification_focus_protocol", 0) >= 1;
        } catch (RuntimeException e) {
            return false;
        }
    }

    /// When the workout's elapsed time started counting, less pauses; 0 outside plain training.
    private static long trainingStart(RestSnapshot snapshot, long now) {
        if (snapshot == null || snapshot.startedAtMs <= 0 || snapshot.pausedAtMs > 0 || snapshot.isPaused() ||
                snapshot.isRunning() && snapshot.deadlineMs > now) return 0;
        return snapshot.startedAtMs + snapshot.pausedSeconds * 1000L;
    }

    static boolean isResting(RestSnapshot snapshot, long now) {
        return snapshot != null && snapshot.isRunning() && snapshot.deadlineMs > now;
    }

    private static boolean resting(RestSnapshot snapshot, long now) {
        return isResting(snapshot, now);
    }

    /// Rest left for the island, rounded up like the system countdown: "1:31", "0:05".
    static String remainingShort(long remainingMs) {
        long seconds = (Math.max(0, remainingMs) + SECOND_MS - 1) / SECOND_MS;
        return seconds / 60 + ":" + String.format(java.util.Locale.ROOT, "%02d", seconds % 60);
    }

    /// Elapsed workout time short enough for the island: "0m", "52m", "1h 05m".
    static String elapsedShort(long elapsedMs) {
        long minutes = Math.max(0, elapsedMs) / MINUTE_MS;
        return minutes < 60 ? minutes + "m" : minutes / 60 + "h " + String.format(java.util.Locale.ROOT, "%02dm", minutes % 60);
    }

    private static NotificationCompat.Builder create(Context context, RestSnapshot snapshot, long now,
                                                      boolean detailed, PendingIntent extendRest,
                                                      NotificationSetLogging.Card setCard, PendingIntent logSet) {
        String sessionId = snapshot == null ? null : snapshot.sessionId;
        String nextUp = detailed && snapshot != null ? snapshot.nextUp : null;
        // Surfaces without action buttons (the Xiaomi rear display shows title, text and the
        // bar only) can still deliver a card tap, so while a set is on offer (never during a rest
        // or a pause; see NotificationSetLogging.offer), tapping the notification logs that set,
        // and the button stays for other surfaces. The public version behaves the same: it shows
        // the same set values and Log set button, and a surface that draws it (a locked screen
        // hiding sensitive content) must not turn the same tap into opening the app.
        boolean tapLogsSet = setCard != null && logSet != null;
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, RestAlerts.CHANNEL_ONGOING)
                .setSmallIcon(R.drawable.ic_stat_rest)
                .setColor(ContextCompat.getColor(context, R.color.brand_icon))
                .setContentIntent(tapLogsSet ? logSet
                        : RestAlerts.openWorkout(context, sessionId, RestAlerts.NOTIFICATION_ID_ONGOING))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setShowWhen(true)
                // The watch shows its own timer; a mirrored copy would duplicate it.
                .setLocalOnly(true)
                .setCategory(NotificationCompat.CATEGORY_WORKOUT)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setRequestPromotedOngoing(true);

        if (snapshot != null && snapshot.isRunning() && snapshot.deadlineMs > now) {
            // Stock Android's chip draws the chronometer countdown when there is no short text.
            // HyperOS does not draw it in the island, so there the countdown is the short text,
            // redrawn every second by the service.
            if (compactIsland(context)) builder.setShortCriticalText(remainingShort(snapshot.deadlineMs - now));
            String left = remainingShort(snapshot.deadlineMs - now);
            builder.setContentTitle("Resting · " + left + " left")
                    .setContentText(nextUp != null ? left + " left · Next: " + nextUp : left + " left")
                    .setUsesChronometer(true)
                    .setChronometerCountDown(true)
                    .setWhen(snapshot.deadlineMs)
                    .addAction(0, "−30 s", RestActionReceiver.intent(context, RestAction.SHORTEN, snapshot, REQUEST_SHORTEN))
                    .addAction(0, RestAction.EXTEND_LABEL, extendRest)
                    .addAction(0, "Skip", RestActionReceiver.intent(context, RestAction.SKIP, snapshot, REQUEST_SKIP));
            if (snapshot.totalMs > 0) builder.setStyle(restProgress(context, snapshot, now));
        } else if (snapshot != null && snapshot.isPaused()) {
            // The same m:ss as a running rest, in the title too, so the rear display (title and
            // text only) and the island read a paused rest the way they read a running one.
            String left = remainingShort(snapshot.pausedRemainingMs);
            builder.setContentTitle("Rest paused · " + left + " left")
                    .setContentText(left + " left")
                    .setUsesChronometer(false)
                    .setShowWhen(false)
                    .setShortCriticalText(left);
        } else if (snapshot != null && snapshot.pausedAtMs > 0) {
            builder.setContentTitle("Workout paused")
                    .setContentText("Return to the app to resume.")
                    .setUsesChronometer(false)
                    .setShowWhen(false);
            if (compactIsland(context)) builder.setShortCriticalText("Paused");
        } else {
            if (setCard != null) {
                builder.setContentTitle(setCard.title())
                        .setContentText(setCard.values() + " · Tap to log")
                        .addAction(0, NotificationSetLogging.LABEL, logSet)
                        .addAction(0, "Return to workout",
                                RestAlerts.openWorkout(context, sessionId, REQUEST_OPEN_WORKOUT));
            } else {
                builder.setContentTitle("Workout in progress")
                        .setContentText(nextUp != null ? "Next: " + nextUp : "Return to the app to log your next set.")
                        .addAction(0, "Return to workout", RestAlerts.openWorkout(context, sessionId, REQUEST_OPEN_WORKOUT));
            }
            if (snapshot != null && snapshot.startedAtMs > 0) {
                // Counting up from the start, less the time spent paused, reads the workout's
                // elapsed time without any per-second update from the app.
                long start = snapshot.startedAtMs + snapshot.pausedSeconds * 1000L;
                builder.setUsesChronometer(true).setWhen(start);
                if (compactIsland(context)) {
                    String elapsed = elapsedShort(now - start);
                    builder.setShortCriticalText(elapsed);
                    // HyperOS draws no chronometer, and its rear display shows only the title and
                    // text, so the elapsed minutes (redrawn each minute) ride in the title there.
                    if (setCard == null) builder.setContentTitle("Workout in progress · " + elapsed);
                }
            } else {
                builder.setShowWhen(false);
                if (compactIsland(context)) builder.setShortCriticalText("Workout");
            }
        }
        return builder;
    }

    /// The part of the rest already taken, as one accent-coloured track in whole seconds.
    private static NotificationCompat.ProgressStyle restProgress(Context context, RestSnapshot snapshot, long now) {
        int total = (int) Math.max(1, snapshot.totalMs / 1000);
        int left = (int) Math.max(0, (snapshot.deadlineMs - now + 999) / 1000);
        return new NotificationCompat.ProgressStyle()
                .setStyledByProgress(true)
                .addProgressSegment(new NotificationCompat.ProgressStyle.Segment(total)
                        .setColor(ContextCompat.getColor(context, R.color.brand_accent)))
                .setProgress(Math.max(0, Math.min(total, total - left)));
    }
}
