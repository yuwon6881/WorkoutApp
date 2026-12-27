package com.workoutapp.phone;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/// The deadline alarm's receiver. It alerts only for the rest that is still stored as current, so
/// an alarm left over from a replaced, skipped, or finished rest does nothing.
public class RestAlarmReceiver extends BroadcastReceiver {
    static final String EXTRA_SESSION_ID = "session_id";
    static final String EXTRA_GENERATION = "generation";
    static final String EXTRA_TEST = "test";
    static final String EXTRA_SOUND = "sound";
    static final String EXTRA_VIBRATE = "vibrate";
    static final String EXTRA_RETURN = "return";

    // An idle phone may hold an inexact alarm back; a rest that ended long ago is not announced.
    private static final long LATE_LIMIT_MS = 10 * 60 * 1000L;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent.getBooleanExtra(EXTRA_TEST, false)) {
            PendingResult test = goAsync();
            RestAlerts.post(context, null, true, intent.getBooleanExtra(EXTRA_SOUND, true),
                    intent.getBooleanExtra(EXTRA_VIBRATE, false), test::finish);
            return;
        }
        if (intent.getBooleanExtra(EXTRA_RETURN, false)) {
            WorkoutForegroundService.restore(context);
            return;
        }
        RestSnapshot snapshot = WorkoutRecoveryStore.get(context).getRestSnapshot();
        if (snapshot == null || !snapshot.isRunning()
                || !snapshot.isCurrent(intent.getStringExtra(EXTRA_SESSION_ID), intent.getStringExtra(EXTRA_GENERATION))) return;
        long late = System.currentTimeMillis() - snapshot.deadlineMs;
        if (late < -1000 || late > LATE_LIMIT_MS) return;
        // The receiver stays alive until the chime has played; otherwise the process may be
        // reclaimed mid-chime when no service is running.
        PendingResult pending = goAsync();
        WorkoutForegroundService.alertOnce(context, snapshot, pending::finish);
        // The notification turns from the countdown to the workout's time. Where Android had ended the
        // process mid-rest this also brings it back, which an exact alarm is allowed to do.
        WorkoutForegroundService.restore(context);
    }
}
