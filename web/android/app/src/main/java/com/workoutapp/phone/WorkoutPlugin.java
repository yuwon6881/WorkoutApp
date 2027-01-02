package com.workoutapp.phone;

import android.app.ForegroundServiceStartNotAllowedException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/// The web app's only route to the workout store and service (through lib/platform.ts). Every
/// failure is reported to the caller; nothing here claims an alert will arrive because it was
/// scheduled.
@CapacitorPlugin(name = "WorkoutPlugin")
public class WorkoutPlugin extends Plugin {
    static final String EVENT_REST_ACTION = "restAction";
    // The plugin of the page that is open, if any, so a notification tap can tell it at once.
    private static volatile WeakReference<WorkoutPlugin> active = new WeakReference<>(null);
    private volatile String lastServiceError;

    @Override
    public void load() {
        active = new WeakReference<>(this);
    }

    @Override
    protected void handleOnDestroy() {
        if (active.get() == this) {
            active = new WeakReference<>(null);
            NotificationSetLogging.publish(null, null);
            boolean stopped = false;
            if (getActivity() != null && getActivity().isFinishing()) {
                try {
                    RestSnapshot snapshot = store().getRestSnapshot();
                    if (snapshot == null || snapshot.isWorkoutPaused()) {
                        WorkoutForegroundService.stop(getContext());
                        stopped = true;
                    }
                } catch (RuntimeException ignored) {
                    // Best-effort cleanup when the activity is finishing.
                }
            }
            if (!stopped && WorkoutForegroundService.isRunning()) {
                try { WorkoutForegroundService.start(getContext()); } catch (RuntimeException ignored) { /* Best-effort refresh to clear stale Log set card. */ }
            }
        }
        super.handleOnDestroy();
    }

    /// Tells an open page that notification actions are waiting. Without a page they stay stored
    /// and are taken when the workout next opens.
    static void notifyRestAction() {
        WorkoutPlugin plugin = active.get();
        if (plugin != null) plugin.notifyListeners(EVENT_REST_ACTION, new JSObject(), true);
    }

    static void notifyLogSet(Context context, String token) {
        WorkoutPlugin plugin = active.get();
        if (plugin == null || !plugin.hasListeners("logSet")) {
            NotificationSetLogging.publish(null, null);
            if (WorkoutForegroundService.isRunning()) {
                try { WorkoutForegroundService.start(context); } catch (RuntimeException ignored) { /* Best-effort self-heal of stale Log set card. */ }
            }
            return;
        }
        long now = System.currentTimeMillis();
        try {
            RestSnapshot snapshot = WorkoutRecoveryStore.get(context).getRestSnapshot();
            if (!NotificationSetLogging.claim(snapshot, token, now)) return;
        } catch (RuntimeException unreadableRecovery) {
            return;
        }
        if (WorkoutForegroundService.isRunning()) {
            try { WorkoutForegroundService.start(context); } catch (RuntimeException ignored) { /* JS sync refreshes next */ }
        }
        JSObject data = new JSObject();
        data.put("token", token);
        data.put("atMs", now);
        plugin.notifyListeners("logSet", data);
    }

    @PluginMethod
    public void readRestActions(PluginCall call) {
        JSONArray actions = new JSONArray();
        try {
            for (RestAction action : store().getRestActions()) actions.put(action.toJson());
        } catch (JSONException | RuntimeException failure) {
            call.reject("Rest changes from the notification could not be read.", "rest_actions_failed");
            return;
        }
        JSObject result = new JSObject();
        result.put("actions", actions);
        call.resolve(result);
    }

    @PluginMethod
    public void importRestActions(PluginCall call) {
        try {
            java.util.List<String> ids = call.getArray("importedIds").toList();
            String accountId = call.getString("accountId");
            String sessionId = call.getString("sessionId");
            String json = call.getString("recordJson");
            JSONObject record = new JSONObject(json);
            if (!record.getString("accountId").equals(accountId) || !record.getString("sessionId").equals(sessionId))
                throw new IllegalArgumentException("Recovery ownership mismatch");
            JSObject result = new JSObject();
            result.put("committed", store().importRestActions(accountId, sessionId,
                    call.getString("expectedJson"), json, ids));
            call.resolve(result);
        } catch (JSONException | RuntimeException failure) {
            call.reject("Notification changes are still on this device. Try again.", "rest_import_failed", failure);
        }
    }

    @PluginMethod
    public void getRecoveryRecord(PluginCall call) {
        String json = store().getRecovery(call.getString("accountId"));
        JSObject result = new JSObject();
        // JSONObject drops a null value; the page expects an explicit null for "nothing saved".
        result.put("recordJson", json == null ? JSONObject.NULL : json);
        call.resolve(result);
    }

    @PluginMethod
    public void saveRecoveryRecord(PluginCall call) {
        String accountId = call.getString("accountId");
        String recordJson = call.getString("recordJson");
        if (accountId == null || recordJson == null) { call.reject("A saved workout needs an account and a record.", "invalid_record"); return; }
        persist(call, () -> store().saveRecovery(accountId, call.getString("sessionId"), recordJson));
    }

    @PluginMethod
    public void deleteRecoveryRecord(PluginCall call) {
        persist(call, () -> store().deleteRecovery(call.getString("accountId")));
    }

    @PluginMethod
    public void getLastAccountId(PluginCall call) {
        String accountId = store().getLastAccountId();
        JSObject result = new JSObject();
        result.put("accountId", accountId == null ? JSONObject.NULL : accountId);
        call.resolve(result);
    }

    @PluginMethod
    public void setLastAccountId(PluginCall call) {
        persist(call, () -> store().setLastAccountId(call.getString("accountId")));
    }

    @PluginMethod
    public void syncWorkout(PluginCall call) {
        String sessionId = call.getString("sessionId");
        if (sessionId == null || sessionId.isEmpty()) { call.reject("The workout is missing.", "invalid_state"); return; }
        RestSnapshot snapshot = new RestSnapshot(
                sessionId,
                call.getString("generation", ""),
                call.getString("status", RestSnapshot.IDLE),
                longOf(call, "deadlineMs"),
                longOf(call, "pausedRemainingMs"),
                longOf(call, "startedAtMs"),
                longOf(call, "pausedAtMs"),
                longOf(call, "pausedSeconds"),
                Boolean.TRUE.equals(call.getBoolean("alert", false)),
                Boolean.TRUE.equals(call.getBoolean("sound", true)),
                Boolean.TRUE.equals(call.getBoolean("vibrate", false)),
                call.getString("epoch", ""),
                longOf(call, "sequence"),
                longOf(call, "totalMs"),
                call.getString("nextUp"),
                call.getString("origin"),
                (int) longOf(call, "revision"),
                call.getString("unit", "kg"));
        RestSnapshot stored;
        try {
            stored = store().saveRestSnapshotIfNewer(snapshot);
        } catch (RuntimeException failure) {
            call.reject("Workout timing could not be saved. Try again.", "recovery_save_failed", failure);
            return;
        }
        // An older write from this page arrived after a newer one: the newer intent stands.
        if (stored == null) { call.resolve(); return; }
        if (active.get() == this) NotificationSetLogging.publish(sessionId, call.getObject("setCard"));
        // A new rest makes the last "Rest finished" alert old news.
        if (stored.isRunning() && stored.deadlineMs > System.currentTimeMillis()) RestAlerts.clearFinished(getContext());
        // The alarm does not depend on the service, so a rest alerts even if the service is refused.
        RestSchedule.apply(getContext(), stored);
        try {
            WorkoutForegroundService.start(getContext());
            lastServiceError = null;
            call.resolve();
        } catch (RuntimeException failure) {
            boolean refused = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && failure instanceof ForegroundServiceStartNotAllowedException;
            lastServiceError = refused
                    ? "Android did not allow the workout notification to start in the background. It returns when the app is open."
                    : "The workout notification could not start.";
            call.reject(lastServiceError, refused ? "fgs_not_allowed" : "fgs_failed");
        }
    }

    @PluginMethod
    public void stopWorkout(PluginCall call) {
        persist(call, () -> {
            NotificationSetLogging.publish(null, null);
            store().clearRestSnapshot();
            RestSchedule.cancel(getContext());
            RestAlerts.clearFinished(getContext());
            WorkoutForegroundService.stop(getContext());
        });
    }

    @PluginMethod
    public void getAlertCapabilities(PluginCall call) {
        Context context = getContext();
        RestAlerts.createChannels(context);
        JSObject result = new JSObject();
        result.put("exactAlarm", RestSchedule.canScheduleExact(context));
        result.put("notifications", RestAlerts.notificationsEnabled(context));
        result.put("restChannelEnabled", RestAlerts.restChannelEnabled(context));
        result.put("restSoundEnabled", RestAlerts.restSoundEnabled(context));
        result.put("liveUpdates", LiveUpdateNotificationAdapter.canPromote(context));
        result.put("liveUpdatesSupported", LiveUpdateNotificationAdapter.supportsPromotion());
        result.put("serviceError", lastServiceError == null ? JSONObject.NULL : lastServiceError);
        call.resolve(result);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String type = call.getString("type", "app");
        Context context = getContext();
        Intent intent = new Intent();
        if ("exact_alarm".equals(type) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            intent.setAction(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).setData(Uri.parse("package:" + context.getPackageName()));
        } else if ("notifications".equals(type) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
        } else if ("rest_channel".equals(type) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent.setAction(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName())
                    .putExtra(Settings.EXTRA_CHANNEL_ID, RestAlerts.CHANNEL_ALERT);
        } else {
            intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(Uri.parse("package:" + context.getPackageName()));
        }
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(intent);
            call.resolve();
        } catch (RuntimeException failure) {
            call.reject("These settings are not available on this phone.", "settings_unavailable");
        }
    }

    @PluginMethod
    public void testAlert(PluginCall call) {
        RestSchedule.scheduleTest(getContext(), Boolean.TRUE.equals(call.getBoolean("sound", true)),
                Boolean.TRUE.equals(call.getBoolean("vibrate", false)));
        call.resolve();
    }

    /// A timed set reached its target on the open page. Played here, the chime lowers the music and is heard
    /// without a recent tap, and the vibration is the one a rest ends with.
    @PluginMethod
    public void announceSetTimer(PluginCall call) {
        RestAlerts.createChannels(getContext());
        RestAlerts.cue(getContext(), Boolean.TRUE.equals(call.getBoolean("sound", false)),
                Boolean.TRUE.equals(call.getBoolean("vibrate", false)), () -> { });
        call.resolve();
    }

    /// The page's theme, for the system bars now and for the next launch.
    @PluginMethod
    public void setLook(PluginCall call) {
        android.app.Activity activity = getActivity();
        boolean light = Boolean.TRUE.equals(call.getBoolean("light", false));
        if (activity != null) activity.runOnUiThread(() -> AppLook.remember(activity, light));
        call.resolve();
    }

    private WorkoutRecoveryStore store() {
        return WorkoutRecoveryStore.get(getContext());
    }

    private void persist(PluginCall call, Runnable mutation) {
        try {
            mutation.run();
            call.resolve();
        } catch (RuntimeException failure) {
            call.reject("Workout recovery could not be saved. Try again.", "recovery_save_failed", failure);
        }
    }

    /// Reads a JavaScript number as whole milliseconds or a count. Capacitor's getDouble ignores a
    /// value that arrived as a Long, and every epoch timestamp does (it is too big for an Integer),
    /// so the rest deadline and workout start read as 0 and the notification never showed a rest.
    static long longOf(PluginCall call, String key) {
        return longOf(call.getData().opt(key));
    }

    static long longOf(Object value) {
        if (!(value instanceof Number)) return 0L;
        double number = ((Number) value).doubleValue();
        return Double.isNaN(number) || Double.isInfinite(number) ? 0L : ((Number) value).longValue();
    }
}
