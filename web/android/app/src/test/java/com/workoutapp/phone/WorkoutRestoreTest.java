package com.workoutapp.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import android.app.AlarmManager;
import android.app.Application;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.sqlite.SQLiteOpenHelper;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import java.io.File;
import java.lang.reflect.Field;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;

/// What brings the workout's notification back once the process, or the whole phone, has gone.
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 36)
public class WorkoutRestoreTest {
    private static final long HOUR_MS = 60 * 60_000L;
    private Application context;
    private WorkoutRecoveryStore store;
    private SQLiteOpenHelper helper;
    private final long now = System.currentTimeMillis();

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
        // As in a new process: nothing is running.
        WorkoutForegroundService.stop(context);
        while (context().getNextStartedService() != null) { /* forget earlier starts */ }
    }

    @After public void tearDown() {
        helper.close();
    }

    private org.robolectric.shadows.ShadowApplication context() {
        return Shadows.shadowOf(context);
    }

    private void open(long startedAtMs, long pausedAtMs) {
        store.saveRestSnapshotIfNewer(new RestSnapshot("workout-1", "", RestSnapshot.IDLE, 0, 0,
                startedAtMs, pausedAtMs, 0, false, false, false, "page", 1));
    }

    /// Robolectric does not route an explicit broadcast to a manifest receiver without an intent filter, and the
    /// receiver needs the pending result only a real delivery gives it.
    private void alarm(Intent intent) {
        RestAlarmReceiver receiver = new RestAlarmReceiver();
        ContextCompat.registerReceiver(context, receiver, new IntentFilter("alarm"), ContextCompat.RECEIVER_NOT_EXPORTED);
        context.sendBroadcast(intent.setAction("alarm").setPackage(context.getPackageName()));
        Shadows.shadowOf(Looper.getMainLooper()).idle();
        context.unregisterReceiver(receiver);
    }

    private void assertRestored() {
        Intent started = context().getNextStartedService();
        assertNotNull("The workout notification should come back", started);
        assertEquals(WorkoutForegroundService.class.getName(), started.getComponent().getClassName());
    }

    @Test public void theRestAlarmBringsBackTheNotificationOfALostProcess() {
        store.saveRestSnapshotIfNewer(new RestSnapshot("workout-1", "gen-1", RestSnapshot.RUNNING, now, 0,
                now - 600_000, 0, 0, false, false, false, "page", 1, 90_000, null));

        alarm(new Intent().putExtra(RestAlarmReceiver.EXTRA_SESSION_ID, "workout-1")
                .putExtra(RestAlarmReceiver.EXTRA_GENERATION, "gen-1"));

        assertRestored();
    }

    @Test public void theAlarmSetByARefusedServiceBringsItBack() {
        open(now - HOUR_MS, 0);
        alarm(new Intent().putExtra(RestAlarmReceiver.EXTRA_RETURN, true));
        assertRestored();
    }

    @Test public void anAlarmOfAReplacedRestBringsNothingBack() {
        store.saveRestSnapshotIfNewer(new RestSnapshot("workout-1", "gen-2", RestSnapshot.RUNNING, now, 0,
                now - 600_000, 0, 0, false, false, false, "page", 1, 90_000, null));

        alarm(new Intent().putExtra(RestAlarmReceiver.EXTRA_SESSION_ID, "workout-1")
                .putExtra(RestAlarmReceiver.EXTRA_GENERATION, "gen-1"));

        assertNull(context().getNextStartedService());
    }

    @Test public void aRestartOrAnUpdateBringsBackAWorkoutUnderWay() {
        open(now - HOUR_MS, 0);
        new BootReceiver().onReceive(context, new Intent(Intent.ACTION_BOOT_COMPLETED));
        assertRestored();
        new BootReceiver().onReceive(context, new Intent(Intent.ACTION_MY_PACKAGE_REPLACED));
        assertRestored();
    }

    @Test public void aRestartLeavesAPausedForgottenOrFinishedWorkoutToTheApp() {
        Intent boot = new Intent(Intent.ACTION_BOOT_COMPLETED);
        new BootReceiver().onReceive(context, boot);
        assertNull("No workout is open", context().getNextStartedService());

        open(now - HOUR_MS, now - 5_000);
        new BootReceiver().onReceive(context, boot);
        assertNull("Paused", context().getNextStartedService());

        store.clearRestSnapshot();
        open(now - BootReceiver.STILL_TRAINING_MS - HOUR_MS, 0);
        new BootReceiver().onReceive(context, boot);
        assertNull("Left open since long before", context().getNextStartedService());
    }

    @Test public void aChangedAlarmPermissionOnlyArmsTheRest() {
        open(now - HOUR_MS, 0);
        new BootReceiver().onReceive(context, new Intent(AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED));
        assertNull(context().getNextStartedService());
    }
}
