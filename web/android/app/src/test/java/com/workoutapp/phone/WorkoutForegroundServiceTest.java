package com.workoutapp.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.AlarmManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.database.sqlite.SQLiteOpenHelper;
import java.io.File;
import java.lang.reflect.Field;
import java.util.Collections;
import java.util.List;
import java.util.stream.Collectors;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.android.controller.ServiceController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlarmManager;
import org.robolectric.shadows.ShadowService;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class WorkoutForegroundServiceTest {
    private Context context;
    private WorkoutRecoveryStore store;
    private SQLiteOpenHelper helper;

    @Before public void setUp() throws Exception {
        Field instance = WorkoutRecoveryStore.class.getDeclaredField("instance");
        instance.setAccessible(true);
        instance.set(null, null);
        context = RuntimeEnvironment.getApplication();
        new File(context.getNoBackupFilesDir(), "workout_recovery.db").delete();
        store = WorkoutRecoveryStore.get(context);
        Field field = WorkoutRecoveryStore.class.getDeclaredField("helper");
        field.setAccessible(true);
        helper = (SQLiteOpenHelper) field.get(store);
    }

    @After public void tearDown() {
        helper.close();
    }

    private static Intent refreshIntent(Context context) {
        return new Intent(context, WorkoutForegroundService.class)
                .setAction(WorkoutForegroundService.ACTION_REFRESH);
    }

    @Test public void pausedWorkoutStopsForegroundAndDismissesNotificationWhenTaskRemoved() {
        long now = System.currentTimeMillis();
        RestSnapshot paused = new RestSnapshot("workout-1", "", RestSnapshot.IDLE, 0, 0,
                now - 600_000, now - 5_000, 0, true, true, false, "page", 1);
        store.saveRestSnapshotIfNewer(paused);

        ServiceController<WorkoutForegroundService> controller = Robolectric.buildService(WorkoutForegroundService.class);
        WorkoutForegroundService service = controller.create().get();
        int mode = service.onStartCommand(refreshIntent(context), 0, 1);

        assertEquals(Service.START_NOT_STICKY, mode);
        ShadowService shadow = Shadows.shadowOf(service);
        assertFalse(shadow.isStoppedBySelf());
        assertFalse(shadow.isForegroundStopped());

        service.onTaskRemoved(new Intent());

        assertTrue(shadow.isForegroundStopped());
        assertTrue(shadow.getNotificationShouldRemoved());
        assertTrue(shadow.isStoppedBySelf());
    }

    @Test public void pausedRestStopsForegroundAndDismissesNotificationWhenTaskRemoved() {
        long now = System.currentTimeMillis();
        RestSnapshot pausedRest = new RestSnapshot("workout-1", "gen-1", RestSnapshot.PAUSED, 0, 30_000,
                now - 600_000, 0, 0, true, true, false, "page", 1);
        store.saveRestSnapshotIfNewer(pausedRest);

        ServiceController<WorkoutForegroundService> controller = Robolectric.buildService(WorkoutForegroundService.class);
        WorkoutForegroundService service = controller.create().get();
        int mode = service.onStartCommand(refreshIntent(context), 0, 1);

        assertEquals(Service.START_NOT_STICKY, mode);
        service.onTaskRemoved(new Intent());

        ShadowService shadow = Shadows.shadowOf(service);
        assertTrue(shadow.isForegroundStopped());
        assertTrue(shadow.getNotificationShouldRemoved());
        assertTrue(shadow.isStoppedBySelf());
    }

    @Test public void systemRestartDoesNotResurrectPausedWorkoutNotification() {
        long now = System.currentTimeMillis();
        RestSnapshot paused = new RestSnapshot("workout-1", "", RestSnapshot.IDLE, 0, 0,
                now - 600_000, now - 5_000, 0, true, true, false, "page", 1);
        store.saveRestSnapshotIfNewer(paused);

        ServiceController<WorkoutForegroundService> controller = Robolectric.buildService(WorkoutForegroundService.class);
        WorkoutForegroundService service = controller.create().get();
        int mode = service.onStartCommand(null, 0, 1);

        assertEquals(Service.START_NOT_STICKY, mode);
        ShadowService shadow = Shadows.shadowOf(service);
        assertNull(shadow.getLastForegroundNotification());
        assertTrue(shadow.isStoppedBySelf());
    }

    @Test public void activeWorkoutStaysStickyAndRunningWhenTaskRemoved() {
        long now = System.currentTimeMillis();
        RestSnapshot training = new RestSnapshot("workout-1", "", RestSnapshot.IDLE, 0, 0,
                now - 600_000, 0, 0, true, true, false, "page", 1);
        store.saveRestSnapshotIfNewer(training);

        ServiceController<WorkoutForegroundService> controller = Robolectric.buildService(WorkoutForegroundService.class);
        WorkoutForegroundService service = controller.create().get();
        int mode = service.onStartCommand(refreshIntent(context), 0, 1);

        assertEquals(Service.START_STICKY, mode);
        service.onTaskRemoved(new Intent());

        ShadowService shadow = Shadows.shadowOf(service);
        assertFalse(shadow.isStoppedBySelf());
        assertFalse(shadow.isForegroundStopped());
    }

    @Test public void runningRestStaysStickyAndRunningWhenTaskRemoved() {
        long now = System.currentTimeMillis();
        RestSnapshot resting = new RestSnapshot("workout-1", "gen-1", RestSnapshot.RUNNING, now + 60_000, 0,
                now - 600_000, 0, 0, true, true, false, "page", 1, 90_000, null);
        store.saveRestSnapshotIfNewer(resting);

        ServiceController<WorkoutForegroundService> controller = Robolectric.buildService(WorkoutForegroundService.class);
        WorkoutForegroundService service = controller.create().get();
        int mode = service.onStartCommand(refreshIntent(context), 0, 1);

        assertEquals(Service.START_STICKY, mode);
        service.onTaskRemoved(new Intent());

        ShadowService shadow = Shadows.shadowOf(service);
        assertFalse(shadow.isStoppedBySelf());
        assertFalse(shadow.isForegroundStopped());
    }

    @Test public void earlyDeadlineCallbackTransitionsNotificationToTrainingState() throws Exception {
        long now = System.currentTimeMillis();
        RestSnapshot resting = new RestSnapshot("workout-1", "gen-1", RestSnapshot.RUNNING, now + 200, 0,
                now - 600_000, 0, 0, false, false, false, "page", 1, 90_000, null);
        store.saveRestSnapshotIfNewer(resting);

        ServiceController<WorkoutForegroundService> controller = Robolectric.buildService(WorkoutForegroundService.class);
        WorkoutForegroundService service = controller.create().get();
        service.onStartCommand(refreshIntent(context), 0, 1);

        java.lang.reflect.Method onDeadline = WorkoutForegroundService.class.getDeclaredMethod("onDeadline");
        onDeadline.setAccessible(true);
        onDeadline.invoke(service);

        ShadowService shadow = Shadows.shadowOf(service);
        String title = shadow.getLastForegroundNotification().extras.getString(android.app.Notification.EXTRA_TITLE);
        assertFalse("Notification should leave resting state on early deadline callback, got: " + title,
                title != null && title.startsWith("Resting"));
        assertEquals(RestAlerts.NOTIFICATION_ID_ONGOING, shadow.getLastForegroundNotificationId());
    }

    @Test public void skippingARunningRestReplacesTheRestNotificationId() {
        long now = System.currentTimeMillis();
        RestSnapshot resting = new RestSnapshot("workout-1", "gen-1", RestSnapshot.RUNNING, now + 60_000, 0,
                now - 600_000, 0, 0, false, false, false, "page", 1, 90_000, null);
        store.saveRestSnapshotIfNewer(resting);

        ServiceController<WorkoutForegroundService> controller = Robolectric.buildService(WorkoutForegroundService.class);
        WorkoutForegroundService service = controller.create().get();
        service.onStartCommand(refreshIntent(context), 0, 1);

        ShadowService shadow = Shadows.shadowOf(service);
        assertEquals(RestAlerts.NOTIFICATION_ID_ONGOING_REST, shadow.getLastForegroundNotificationId());

        RestSnapshot skipped = new RestSnapshot("workout-1", "", RestSnapshot.IDLE, 0, 0,
                now - 600_000, 0, 0, false, false, false, "page", 2, 0, null);
        store.saveRestSnapshotIfNewer(skipped);
        service.onStartCommand(refreshIntent(context), 0, 2);

        assertEquals(RestAlerts.NOTIFICATION_ID_ONGOING, shadow.getLastForegroundNotificationId());
        String title = shadow.getLastForegroundNotification().extras.getString(android.app.Notification.EXTRA_TITLE);
        assertFalse("Notification should leave resting state on skip, got: " + title,
                title != null && title.startsWith("Resting"));
    }

    /// A service whose workout is resting and which Android will not let into the foreground.
    private ShadowService refusedService(long now) {
        store.saveRestSnapshotIfNewer(new RestSnapshot("workout-1", "gen-1", RestSnapshot.RUNNING, now + 60_000, 0,
                now - 600_000, 0, 0, true, true, false, "page", 1, 90_000, null));
        refused = Robolectric.buildService(WorkoutForegroundService.class).create().get();
        ShadowService shadow = Shadows.shadowOf(refused);
        shadow.setThrowInStartForeground(new IllegalStateException("Service.startForeground() not allowed"));
        return shadow;
    }

    private WorkoutForegroundService refused;

    private List<Long> alarms() {
        return Shadows.shadowOf(context.getSystemService(AlarmManager.class)).getScheduledAlarms().stream()
                .map(ShadowAlarmManager.ScheduledAlarm::getTriggerAtMs).sorted().collect(Collectors.toList());
    }

    @Test public void aRefusedRestartEndsQuietlyAndComesBackOnAnAlarm() {
        long now = System.currentTimeMillis();
        ShadowService shadow = refusedService(now);

        // Android restarting the lost service itself, with the app off screen.
        assertEquals(Service.START_NOT_STICKY, refused.onStartCommand(null, 0, 1));

        assertTrue(shadow.isStoppedBySelf());
        assertEquals("workout-1", store.getRestSnapshot().sessionId);
        List<Long> alarms = alarms();
        assertEquals("One alarm to come back with, one for the end of the rest", 2, alarms.size());
        assertTrue(alarms.get(0) < now + 30_000);
        assertEquals(now + 60_000, (long) alarms.get(1));
    }

    @Test public void refusedAgainOnItsReturnItWaitsForTheAppAndTheRestStillEndsOnTime() {
        long now = System.currentTimeMillis();
        ShadowService shadow = refusedService(now);

        assertEquals(Service.START_NOT_STICKY, refused.onStartCommand(refreshIntent(context), 0, 1));

        assertTrue(shadow.isStoppedBySelf());
        assertEquals(Collections.singletonList(now + 60_000), alarms());
    }
}
