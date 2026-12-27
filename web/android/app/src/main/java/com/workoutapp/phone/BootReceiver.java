package com.workoutapp.phone;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.app.AlarmManager;

/// Alarms and the workout notification do not survive a reboot or an app update. A rest whose deadline
/// is still ahead is armed again; one that ended while the phone was off is never replayed. A workout
/// under way gets its notification back, unless it was paused or left open so long ago that nobody is
/// training: that one waits in the app.
public class BootReceiver extends BroadcastReceiver {
    static final long STILL_TRAINING_MS = 6 * 60 * 60_000L;

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        boolean restarted = Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action);
        if (!restarted && !AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equals(action)) return;
        RestSnapshot snapshot = WorkoutRecoveryStore.get(context).getRestSnapshot();
        if (snapshot == null) return;
        long now = System.currentTimeMillis();
        if (snapshot.isRunning() && snapshot.deadlineMs > now) RestSchedule.apply(context, snapshot);
        if (restarted && now - snapshot.startedAtMs < STILL_TRAINING_MS) WorkoutForegroundService.restore(context);
    }
}
