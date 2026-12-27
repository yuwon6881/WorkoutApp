package com.workoutapp.phone;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

/// Keeps the active workout visible and its rest on time while the app is in the background. It
/// holds no state of its own: every start reads the stored snapshot, so a restart after process
/// loss shows the same workout, and a command that arrives late cannot restore an older rest.
public class WorkoutForegroundService extends Service {
    static final String ACTION_REFRESH = "com.workoutapp.phone.REFRESH";

    // A deadline this recent still alerts when the service sees it; anything older is a rest that
    // already ended while nothing was running, and is shown as finished instead of replayed.
    static final long ALERT_GRACE_MS = 10_000L;
    private static final String TAG = "WorkoutService";
    private static final long MAX_WAKE_LOCK_MS = 15 * 60 * 1000L;
    private static final long WAKE_LOCK_GRACE_MS = 5000L;

    private static volatile boolean running;
    private static volatile WorkoutForegroundService instance;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable deadline = this::onDeadline;
    private final Runnable progress = this::onProgress;
    /// The lock screen, the island and the rear display are only stale to somebody looking at them.
    private final BroadcastReceiver screenOn = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (running && !MainActivity.isResumed()) backgroundSync.look();
        }
    };
    private PowerManager.WakeLock wakeLock;
    private WorkoutBackgroundSync backgroundSync;
    private int activeNotificationId;

    static boolean isRunning() {
        return running;
    }

    static void onActivityVisibilityChanged(Context context, boolean visible) {
        WorkoutForegroundService active = instance;
        if (active == null) return;
        active.handler.post(active::updateBackgroundSync);
    }

    /// Brings the stored workout's notification back when nothing shows it any more, as after Android
    /// ended the process or the phone restarted. Only for callers Android lets start a foreground service:
    /// an exact alarm, the end of a boot or update, the app on screen. Refused, it returns with the app.
    static void restore(Context context) {
        try {
            RestSnapshot snapshot = WorkoutRecoveryStore.get(context).getRestSnapshot();
            if (snapshot != null && !snapshot.isWorkoutPaused()) start(context);
        } catch (RuntimeException refused) {
            Log.w(TAG, "The workout notification returns when the app is opened.", refused);
        }
    }

    /// Starts or refreshes the service. Android refuses a foreground start from the background;
    /// the caller reports that instead of pretending the workout is shown.
    static void start(Context context) {
        Intent intent = new Intent(context, WorkoutForegroundService.class).setAction(ACTION_REFRESH);
        if (running) context.startService(intent);
        else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent);
        else context.startService(intent);
    }

    static void stop(Context context) {
        running = false;
        context.stopService(new Intent(context, WorkoutForegroundService.class));
        RestAlerts.clearOngoing(context);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        instance = this;
        RestAlerts.createChannels(this);
        ContextCompat.registerReceiver(this, screenOn, new IntentFilter(Intent.ACTION_SCREEN_ON),
                ContextCompat.RECEIVER_NOT_EXPORTED);
        backgroundSync = new WorkoutBackgroundSync(new WorkoutBackgroundSync.Callback() {
            @Override
            public RestSnapshot currentSnapshot() {
                return WorkoutRecoveryStore.get(WorkoutForegroundService.this).getRestSnapshot();
            }

            @Override
            public String pageRecovery(String sessionId) {
                return WorkoutRecoveryStore.get(WorkoutForegroundService.this).getRecoveryForSession(sessionId);
            }

            @Override
            public void onRemoteUpdated(RestSnapshot expected, RestSnapshot updated) {
                handler.post(() -> {
                    if (instance != WorkoutForegroundService.this || !running || MainActivity.isResumed()) return;
                    RestSnapshot accepted = WorkoutRecoveryStore.get(WorkoutForegroundService.this)
                            .applyRemoteSnapshot(expected, updated);
                    if (accepted == null) return;
                    // Drop any stale "Log set" card from before the watch moved the workout on.
                    NotificationSetLogging.publish(null, null);
                    long now = System.currentTimeMillis();
                    if (accepted.isRunning() && accepted.deadlineMs > now) RestAlerts.clearFinished(WorkoutForegroundService.this);
                    promote(accepted, now);
                    apply(accepted, now);
                    updateBackgroundSync();
                });
            }

            @Override
            public void onRemoteFinished(RestSnapshot expected) {
                handler.post(() -> {
                    if (instance != WorkoutForegroundService.this || !running || MainActivity.isResumed()) return;
                    WorkoutRecoveryStore store = WorkoutRecoveryStore.get(WorkoutForegroundService.this);
                    RestSnapshot current = store.getRestSnapshot();
                    if (current == null || !current.sessionId.equals(expected.sessionId)
                            || !current.epoch.equals(expected.epoch) || current.sequence != expected.sequence) return;
                    NotificationSetLogging.publish(null, null);
                    store.clearRestSnapshot();
                    RestSchedule.cancel(WorkoutForegroundService.this);
                    RestAlerts.clearFinished(WorkoutForegroundService.this);
                    dismissOngoing();
                    stopSelf();
                });
            }
        });
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        RestSnapshot snapshot = WorkoutRecoveryStore.get(this).getRestSnapshot();
        // Being started as a foreground service obliges a notification even when there is no
        // longer a workout to show, so promote first and stop afterwards. A null intent is a
        // system restart after process loss, which must not resurrect a paused workout's island.
        if (snapshot == null || (intent == null && snapshot.isWorkoutPaused())) {
            if (intent != null) promote(snapshot);
            dismissOngoing();
            stopSelf();
            return START_NOT_STICKY;
        }
        long now = System.currentTimeMillis();
        if (!promote(snapshot, now)) {
            // Android restarts a lost service while the app is off screen and may then refuse it the
            // foreground. Left to throw, that ended the process again, and each restart did the same. The
            // rest still ends on time: its alarm does not need the service.
            RestSchedule.apply(this, snapshot);
            if (intent == null) RestSchedule.returnWorkout(this);
            dismissOngoing();
            stopSelf();
            return START_NOT_STICKY;
        }
        apply(snapshot, now);
        updateBackgroundSync();
        return snapshot.isWorkoutPaused() ? START_NOT_STICKY : START_STICKY;
    }

    private void updateBackgroundSync() {
        if (backgroundSync == null) return;
        if (!running || MainActivity.isResumed()) {
            backgroundSync.stop();
            return;
        }
        RestSnapshot snapshot = WorkoutRecoveryStore.get(this).getRestSnapshot();
        if (snapshot != null && snapshot.origin != null) backgroundSync.start();
        else backgroundSync.stop();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        RestSnapshot snapshot = WorkoutRecoveryStore.get(this).getRestSnapshot();
        if (snapshot == null || snapshot.isWorkoutPaused()) {
            dismissOngoing();
            stopSelf();
        }
        super.onTaskRemoved(rootIntent);
    }

    private void dismissOngoing() {
        running = false;
        activeNotificationId = 0;
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        RestAlerts.clearOngoing(this);
    }

    private boolean promote(RestSnapshot snapshot) {
        return promote(snapshot, System.currentTimeMillis());
    }

    /// Shows the snapshot in the foreground notification; false when Android refuses the foreground.
    private boolean promote(RestSnapshot snapshot, long now) {
        boolean resting = LiveUpdateNotificationAdapter.isResting(snapshot, now);
        int id = resting ? RestAlerts.NOTIFICATION_ID_ONGOING_REST : RestAlerts.NOTIFICATION_ID_ONGOING;
        int otherId = resting ? RestAlerts.NOTIFICATION_ID_ONGOING : RestAlerts.NOTIFICATION_ID_ONGOING_REST;
        Notification notification = LiveUpdateNotificationAdapter.build(this, snapshot, now);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(id, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(id, notification);
            }
        } catch (IllegalStateException refused) {
            // ForegroundServiceStartNotAllowedException, from Android 12.
            Log.w(TAG, "Android refused the workout notification in the background.", refused);
            return false;
        }
        // Switching between the ProgressStyle rest card and the plain training card under separate
        // IDs tears down the old card cleanly without leaving foreground, avoiding rear-display
        // freezes when a skip arrives right after a 1-second tick.
        if (activeNotificationId != id) {
            activeNotificationId = id;
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.cancel(otherId);
        }
        return true;
    }

    private void apply(RestSnapshot snapshot, long now) {
        handler.removeCallbacks(deadline);
        handler.removeCallbacks(progress);
        releaseWakeLock();
        long refresh = LiveUpdateNotificationAdapter.refreshDelayMs(this, snapshot, now);
        if (refresh > 0) handler.postDelayed(progress, refresh);
        RestSchedule.apply(this, snapshot);
        long remaining = snapshot.deadlineMs - now;
        if (snapshot.isRunning() && remaining > 0) {
            // The alarm is the fallback for process loss; while this process lives, a bounded
            // wake lock keeps the callback on time through the rest and releases itself after.
            acquireWakeLock(Math.min(MAX_WAKE_LOCK_MS, remaining + WAKE_LOCK_GRACE_MS));
            handler.postDelayed(deadline, remaining);
        } else if (snapshot.isRunning() && -remaining <= ALERT_GRACE_MS) {
            alertOnce(this, snapshot);
        }
    }

    private void onDeadline() {
        handler.removeCallbacks(progress);
        RestSnapshot snapshot = WorkoutRecoveryStore.get(this).getRestSnapshot();
        long now = System.currentTimeMillis();
        boolean ended = snapshot != null && snapshot.isRunning() && snapshot.deadlineMs <= now + 500;
        PowerManager.WakeLock held = wakeLock;
        wakeLock = null;
        if (ended) {
            alertOnce(this, snapshot, () -> releaseWakeLock(held));
        } else {
            releaseWakeLock(held);
        }
        if (snapshot != null) {
            // When the callback fires a few hundred milliseconds early, build at the deadline so
            // the notification and rear display leave "Resting · 0:01 left" immediately instead of
            // risking a stale card once the wake lock is released.
            long effectiveNow = ended ? Math.max(now, snapshot.deadlineMs) : now;
            promote(snapshot, effectiveNow);
            scheduleProgress(snapshot, effectiveNow);
        }
    }

    private void scheduleProgress(RestSnapshot snapshot) {
        scheduleProgress(snapshot, System.currentTimeMillis());
    }

    private void scheduleProgress(RestSnapshot snapshot, long now) {
        long refresh = LiveUpdateNotificationAdapter.refreshDelayMs(this, snapshot, now);
        if (refresh > 0) handler.postDelayed(progress, refresh);
    }

    /// Redraws the notification while something the system cannot draw changes: the rest
    /// seconds left in the title/text every second, and on HyperOS the island's elapsed minutes.
    private void onProgress() {
        RestSnapshot snapshot = WorkoutRecoveryStore.get(this).getRestSnapshot();
        if (snapshot == null) return;
        long now = System.currentTimeMillis();
        // A rest that has run out redraws into the training state here too, not only in the
        // deadline callback: a delayed callback otherwise leaves surfaces that cache the
        // promoted notification (the Xiaomi rear display) stuck on "Resting" at a full bar.
        // Either way the next tick is scheduled, so elapsed-minute updates continue.
        if (snapshot.isRunning() && snapshot.deadlineMs <= now) {
            promote(snapshot);
            scheduleProgress(snapshot);
            return;
        }
        if (LiveUpdateNotificationAdapter.refreshDelayMs(this, snapshot, now) <= 0) return;
        promote(snapshot);
        scheduleProgress(snapshot);
    }

    /// Alerts for the stored rest at most once on this device, whichever of the page, this
    /// callback, and the alarm gets there first.
    static void alertOnce(Context context, RestSnapshot snapshot) {
        alertOnce(context, snapshot, () -> { });
    }

    /// The chime and vibration need no notification permission, so they play even when the rest
    /// notification is off. `done` runs once the chime has finished.
    static void alertOnce(Context context, RestSnapshot snapshot, Runnable done) {
        if (!RestSchedule.alerts(snapshot)
                || !WorkoutRecoveryStore.get(context).claimRestAlert(snapshot.sessionId, snapshot.generation)) {
            done.run();
            return;
        }
        RestAlerts.post(context, snapshot.sessionId, snapshot.alert, snapshot.sound, snapshot.vibrate, done);
    }

    private void acquireWakeLock(long timeoutMs) {
        PowerManager power = getSystemService(PowerManager.class);
        if (power == null) return;
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "WorkoutApp:Rest");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(timeoutMs);
    }

    private void releaseWakeLock() {
        releaseWakeLock(wakeLock);
        wakeLock = null;
    }

    private static void releaseWakeLock(PowerManager.WakeLock lock) {
        if (lock != null && lock.isHeld()) lock.release();
    }

    @Override
    public void onDestroy() {
        unregisterReceiver(screenOn);
        if (backgroundSync != null) backgroundSync.stop();
        if (instance == this) instance = null;
        handler.removeCallbacks(deadline);
        handler.removeCallbacks(progress);
        releaseWakeLock();
        // An ended workout takes its alarm with it; a service the system reclaimed mid-rest leaves
        // the alarm armed so the rest still alerts.
        if (WorkoutRecoveryStore.get(this).getRestSnapshot() == null) RestSchedule.cancel(this);
        running = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
