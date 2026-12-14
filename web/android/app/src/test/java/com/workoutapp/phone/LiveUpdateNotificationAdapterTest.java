package com.workoutapp.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.Notification;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.Shadows;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class LiveUpdateNotificationAdapterTest {
    private Context context;

    @Before public void setUp() {
        context = RuntimeEnvironment.getApplication();
        RestAlerts.createChannels(context);
    }

    @After public void clearSetOffer() {
        NotificationSetLogging.publish(null, null);
    }

    private static RestSnapshot resting(String nextUp) {
        long now = System.currentTimeMillis();
        return new RestSnapshot("workout-1", "gen-1", RestSnapshot.RUNNING, now + 60_000, 0, now - 600_000, 0, 0,
                true, true, false, "page", 1, 90_000, nextUp);
    }

    private static String text(Notification notification) {
        CharSequence value = notification.extras.getCharSequence(Notification.EXTRA_TEXT);
        return value == null ? null : value.toString();
    }

    @Test public void aRunningRestCountsDownInTheChipAndOffersRestButtons() {
        Notification notification = LiveUpdateNotificationAdapter.build(context, resting(null));
        assertTrue(notification.extras.getBoolean(Notification.EXTRA_CHRONOMETER_COUNT_DOWN));
        // A short critical text would replace the countdown in the status-bar chip.
        assertNull(notification.getShortCriticalText());
        assertEquals(3, notification.actions.length);
        assertEquals("−30 s", notification.actions[0].title.toString());
        assertEquals("+30 s", notification.actions[1].title.toString());
        assertEquals("Skip", notification.actions[2].title.toString());
        assertEquals(Notification.ProgressStyle.class.getName(), notification.extras.getString(Notification.EXTRA_TEMPLATE));
        // Notification.EXTRA_REQUEST_PROMOTED_ONGOING is hidden from the public SDK.
        assertTrue(notification.extras.getBoolean("android.requestPromotedOngoing"));
    }

    @Test public void theNextSetIsPrivateAndTheLockScreenVersionStaysGeneric() {
        Notification notification = LiveUpdateNotificationAdapter.build(context, resting("Bench press · set 2 · 80 kg × 8"));
        assertEquals(Notification.VISIBILITY_PRIVATE, notification.visibility);
        assertTrue(text(notification).endsWith("left · Next: Bench press · set 2 · 80 kg × 8"));
        assertNotNull(notification.publicVersion);
        assertTrue(text(notification.publicVersion).endsWith(" left"));
        // The lock screen keeps the rest buttons.
        assertEquals(3, notification.publicVersion.actions.length);
    }

    @Test public void withoutANextSetTheWholeNotificationIsPublic() {
        Notification notification = LiveUpdateNotificationAdapter.build(context, resting(null));
        assertEquals(Notification.VISIBILITY_PUBLIC, notification.visibility);
        assertNull(notification.publicVersion);
    }

    @Test public void trainingAndPausedStatesHaveNoRestButtons() {
        long now = System.currentTimeMillis();
        RestSnapshot training = new RestSnapshot("workout-1", "", RestSnapshot.IDLE, 0, 0, now - 600_000, 0, 0,
                true, true, false, "page", 1);
        Notification notification = LiveUpdateNotificationAdapter.build(context, training);
        assertEquals(1, notification.actions.length);
        assertEquals("Return to workout", notification.actions[0].title.toString());
        // Off HyperOS the chronometer keeps training time current without a redraw.
        assertEquals(0, LiveUpdateNotificationAdapter.refreshDelayMs(context, training, now));
        RestSnapshot paused = new RestSnapshot("workout-1", "gen-1", RestSnapshot.PAUSED, 0, 30_000, now - 600_000, 0, 0,
                true, true, false, "page", 1);
        assertNull(LiveUpdateNotificationAdapter.build(context, paused).actions);
        // A paused rest reads like a running one, m:ss, in the title the rear display shows.
        Notification pausedRest = LiveUpdateNotificationAdapter.build(context, paused);
        assertEquals("Rest paused · 0:30 left", pausedRest.extras.getString(Notification.EXTRA_TITLE));
        assertEquals("0:30", pausedRest.getShortCriticalText());
        // Off HyperOS the training title stays plain: the chip's chronometer shows the time.
        assertEquals("Workout in progress", notification.extras.getString(Notification.EXTRA_TITLE));
    }

    @Test public void aRestOfUnknownLengthStillCountsItsSecondsWithoutABar() {
        long now = System.currentTimeMillis();
        RestSnapshot unknownLength = new RestSnapshot("workout-1", "gen-1", RestSnapshot.RUNNING, now + 60_000, 0, now, 0, 0,
                true, true, false, "page", 1);
        Notification notification = LiveUpdateNotificationAdapter.build(context, unknownLength);
        assertNull(notification.extras.getString(Notification.EXTRA_TEMPLATE));
        assertTrue(notification.extras.getString(Notification.EXTRA_TITLE).endsWith(" left"));
        long delay = LiveUpdateNotificationAdapter.refreshDelayMs(context, unknownLength, now);
        assertTrue(delay > 0 && delay <= 1_020);
    }

    @Test public void hyperOsKeepsTheIslandToShortTextWhileStockAndroidKeepsTheChronometer() {
        long now = System.currentTimeMillis();
        RestSnapshot training = new RestSnapshot("workout-1", "", RestSnapshot.IDLE, 0, 0, now - 600_000, 0, 0,
                true, true, false, "page", 1);
        assertNull(LiveUpdateNotificationAdapter.build(context, training).getShortCriticalText());
        assertEquals(0, LiveUpdateNotificationAdapter.refreshDelayMs(context, training, now));

        Settings.System.putInt(context.getContentResolver(), "notification_focus_protocol", 3);
        assertEquals("10m", LiveUpdateNotificationAdapter.build(context, training).getShortCriticalText());
        long delay = LiveUpdateNotificationAdapter.refreshDelayMs(context, training, now);
        assertTrue(delay > 0 && delay <= 60_000);
        RestSnapshot paused = new RestSnapshot("workout-1", "", RestSnapshot.IDLE, 0, 0, now - 600_000, now - 1000, 0,
                true, true, false, "page", 1);
        assertEquals("Paused", LiveUpdateNotificationAdapter.build(context, paused).getShortCriticalText());
        assertEquals(0, LiveUpdateNotificationAdapter.refreshDelayMs(context, paused, now));
        // The rear display draws neither the island's short text nor the chronometer, only the
        // title and text, so the elapsed minutes ride in the title there as well.
        assertEquals("Workout in progress · 10m",
                LiveUpdateNotificationAdapter.build(context, training).extras.getString(Notification.EXTRA_TITLE));
        // HyperOS does not draw the chronometer in the island, so a rest counts down in the short
        // text, redrawn every second.
        RestSnapshot rest = resting(null);
        String left = LiveUpdateNotificationAdapter.build(context, rest).getShortCriticalText().toString();
        assertTrue(left.equals("1:00") || left.equals("0:59"));
        long restDelay = LiveUpdateNotificationAdapter.refreshDelayMs(context, rest, now);
        assertTrue(restDelay > 0 && restDelay <= 1_020);
        assertEquals("1h 05m", LiveUpdateNotificationAdapter.elapsedShort(65 * 60_000L));
        assertEquals("1:31", LiveUpdateNotificationAdapter.remainingShort(90_001L));
        assertEquals("0:05", LiveUpdateNotificationAdapter.remainingShort(5_000L));
        // The island takes the Live Update itself; no Xiaomi focus payload rides along.
        assertNull(LiveUpdateNotificationAdapter.build(context, rest).extras.getString("miui.focus.param"));
    }

    @Test public void theRestButtonIsAForegroundBroadcast() {
        Intent broadcast = Shadows.shadowOf(LiveUpdateNotificationAdapter.build(context, resting(null))
                .actions[1].actionIntent).getSavedIntent();
        assertEquals(RestAction.EXTEND, broadcast.getStringExtra(RestActionReceiver.EXTRA_KIND));
        assertTrue((broadcast.getFlags() & Intent.FLAG_RECEIVER_FOREGROUND) != 0);
    }

    @Test public void aPreviousCardsButtonRetainsItsOriginalRestGeneration() {
        RestSnapshot rest = resting(null);
        PendingIntent previous = LiveUpdateNotificationAdapter.build(context, rest).actions[1].actionIntent;
        PendingIntent current = LiveUpdateNotificationAdapter.build(context, rest.withGeneration("gen-2"))
                .actions[1].actionIntent;
        assertFalse(previous.equals(current));
        assertEquals("gen-1", Shadows.shadowOf(previous).getSavedIntent()
                .getStringExtra(RestActionReceiver.EXTRA_GENERATION));
    }

    @Test public void theLockScreenOffersTheAvailableSetAction() throws Exception {
        RestSnapshot training = resting("Private next set").withRest(RestSnapshot.IDLE, 0, 0, 0);
        publishSet("set-1");
        Notification notification = LiveUpdateNotificationAdapter.build(context, training);
        assertEquals("Bench press · Set 2", notification.publicVersion.extras.getString(Notification.EXTRA_TITLE));
        assertEquals("80 kg × 8 · Tap to log", text(notification.publicVersion));
        PendingIntent log = notification.publicVersion.actions[0].actionIntent;
        assertEquals("Log set", notification.publicVersion.actions[0].title.toString());
        assertEquals("set-1", Shadows.shadowOf(log).getSavedIntent().getStringExtra(NotificationSetLogging.TOKEN));
        // The card tap matches the private version, so whichever version a buttonless surface
        // draws, a tap logs the same set rather than opening the app.
        Intent tap = Shadows.shadowOf(notification.publicVersion.contentIntent).getSavedIntent();
        assertEquals(NotificationSetLogging.ACTION, tap.getAction());
        assertEquals("set-1", tap.getStringExtra(NotificationSetLogging.TOKEN));
    }

    @Test public void theRestTitleCarriesSecondsLeftForSurfacesWithoutButtonsOrChronometer() {
        Notification notification = LiveUpdateNotificationAdapter.build(context, resting(null));
        String title = notification.extras.getString(Notification.EXTRA_TITLE);
        assertTrue(title.startsWith("Resting · "));
        assertTrue(title.contains(":"));
        assertTrue(title.endsWith(" left"));
        long delay = LiveUpdateNotificationAdapter.refreshDelayMs(context, resting(null),
                System.currentTimeMillis());
        assertTrue(delay > 0 && delay <= 1_020);
    }

    @Test public void tappingTheCardLogsTheOfferedSetWhenNoRestIsRunning() throws Exception {
        RestSnapshot training = resting(null).withRest(RestSnapshot.IDLE, 0, 0, 0);
        publishSet("set-1");
        Notification notification = LiveUpdateNotificationAdapter.build(context, training);
        Intent tap = Shadows.shadowOf(notification.contentIntent).getSavedIntent();
        assertEquals(NotificationSetLogging.ACTION, tap.getAction());
        assertEquals("set-1", tap.getStringExtra(NotificationSetLogging.TOKEN));
        // Opening the workout stays available beside Log set.
        assertEquals(2, notification.actions.length);
        assertEquals("Return to workout", notification.actions[1].title.toString());
        // While a rest runs the card tap opens the workout instead of logging early.
        Notification restingNotification = LiveUpdateNotificationAdapter.build(context, resting(null));
        Intent restTap = Shadows.shadowOf(restingNotification.contentIntent).getSavedIntent();
        assertFalse(NotificationSetLogging.ACTION.equals(restTap.getAction()));
    }

    @Test public void aSetActionCanBeClaimedOnceAndOnlyFromTheCurrentTrainingCard() throws Exception {
        long now = System.currentTimeMillis();
        RestSnapshot rest = resting(null);
        RestSnapshot training = rest.withRest(RestSnapshot.IDLE, 0, 0, 0);
        publishSet("set-1");
        PendingIntent stale = NotificationSetLogging.offer(training, now).intent(context);
        publishSet("set-2");
        assertFalse(stale.equals(NotificationSetLogging.offer(training, now).intent(context)));
        assertFalse(NotificationSetLogging.claim(training, "set-1", now));
        assertFalse(NotificationSetLogging.claim(rest, "set-2", now));
        assertTrue(NotificationSetLogging.claim(training, "set-2", now));
        publishSet("set-2");
        assertFalse(NotificationSetLogging.claim(training, "set-2", now));
    }

    @Test public void refreshDelayClampsNegativeElapsedTimeOnHyperOs() {
        Settings.System.putInt(context.getContentResolver(), "notification_focus_protocol", 3);
        long now = System.currentTimeMillis();
        // Slight clock skew where startedAt + pausedSeconds is ahead of now.
        RestSnapshot training = new RestSnapshot("workout-1", "", RestSnapshot.IDLE, 0, 0,
                now + 5_000, 0, 0, true, true, false, "page", 1);
        long delay = LiveUpdateNotificationAdapter.refreshDelayMs(context, training, now);
        assertEquals(60_000L, delay);
    }

    private static void publishSet(String token) throws Exception {
        NotificationSetLogging.publish("workout-1", new JSONObject()
                .put("token", token).put("title", "Bench press · Set 2").put("values", "80 kg × 8"));
    }
}
