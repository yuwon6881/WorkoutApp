package com.workoutapp.phone;

import android.content.Context;
import android.content.Intent;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/// Shown when the app's pages cannot load (no connection) while a workout is saved on this phone.
/// It only reads: the saved sets, the edits still waiting to sync, the workout's elapsed time, and
/// the rest countdown. Retry reopens the app, which picks the saved work up where it left off.
public class WorkoutOfflineRecoveryActivity extends AppCompatActivity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView clock;
    private RestSnapshot snapshot;

    static boolean hasSavedWorkout(Context context) {
        WorkoutRecoveryStore store = WorkoutRecoveryStore.get(context);
        String accountId = store.getLastAccountId();
        return accountId != null && store.getRecovery(accountId) != null;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WorkoutRecoveryStore store = WorkoutRecoveryStore.get(this);
        String accountId = store.getLastAccountId();
        String json = accountId == null ? null : store.getRecovery(accountId);
        snapshot = store.getRestSnapshot();

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(ContextCompat.getColor(this, R.color.brand_bg));
        int outerPad = dp(20);
        root.setPadding(outerPad, dp(40), outerPad, dp(32));

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(roundedBox(R.color.brand_surface, R.color.brand_border, 18));
        int cardPad = dp(22);
        card.setPadding(cardPad, cardPad, cardPad, cardPad);
        LinearLayout.LayoutParams cardParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        root.addView(card, cardParams);

        TextView kicker = text("Saved on this device", 13, R.color.brand_accent, Gravity.START);
        kicker.setTypeface(Typeface.DEFAULT_BOLD);
        kicker.setPadding(0, 0, 0, dp(6));
        card.addView(kicker);

        TextView title = text(workoutTitle(json), 22, R.color.brand_text, Gravity.START);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setPadding(0, 0, 0, dp(14));
        card.addView(title);

        LinearLayout statsBox = new LinearLayout(this);
        statsBox.setOrientation(LinearLayout.VERTICAL);
        statsBox.setBackground(roundedBox(R.color.brand_surface_raised, R.color.brand_border, 12));
        statsBox.setPadding(dp(14), dp(12), dp(14), dp(12));
        LinearLayout.LayoutParams statsParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        statsParams.bottomMargin = dp(14);
        card.addView(statsBox, statsParams);

        String summaryText = summary(json);
        if (!summaryText.isEmpty()) {
            TextView summaryView = text(summaryText, 14, R.color.brand_muted, Gravity.START);
            summaryView.setPadding(0, 0, 0, dp(6));
            statsBox.addView(summaryView);
        }

        clock = text("", 16, R.color.brand_text, Gravity.START);
        clock.setTypeface(Typeface.DEFAULT_BOLD);
        clock.setPadding(0, 0, 0, 0);
        statsBox.addView(clock);

        TextView note = text("The app needs a connection to open. Nothing saved here is changed or discarded.", 13, R.color.brand_muted, Gravity.START);
        note.setPadding(0, 0, 0, dp(18));
        card.addView(note);

        Button retry = new Button(this);
        retry.setText("Try again");
        retry.setAllCaps(false);
        retry.setTextSize(15);
        retry.setTypeface(Typeface.DEFAULT_BOLD);
        retry.setTextColor(ContextCompat.getColor(this, R.color.brand_on_accent));
        retry.setBackground(roundedBox(R.color.brand_accent, R.color.brand_accent, 12));
        retry.setMinHeight(dp(48));
        retry.setOnClickListener(view -> {
            startActivity(new Intent(this, MainActivity.class).putExtra(MainActivity.EXTRA_RETRY, true)
                    .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK));
            finish();
        });
        card.addView(retry, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        setContentView(root);
    }

    @Override
    protected void onResume() {
        super.onResume();
        tick();
    }

    @Override
    protected void onPause() {
        handler.removeCallbacksAndMessages(null);
        super.onPause();
    }

    private void tick() {
        long now = System.currentTimeMillis();
        String line = "";
        if (snapshot != null && snapshot.isRunning() && snapshot.deadlineMs > now) {
            line = "Rest: " + duration(snapshot.deadlineMs - now) + " left";
        } else if (snapshot != null && snapshot.isPaused()) {
            line = "Rest paused: " + duration(snapshot.pausedRemainingMs) + " left";
        } else if (snapshot != null && snapshot.startedAtMs > 0) {
            long end = snapshot.pausedAtMs > 0 ? snapshot.pausedAtMs : now;
            line = "Workout time: " + duration(end - snapshot.startedAtMs - snapshot.pausedSeconds * 1000L);
        }
        clock.setText(line);
        clock.setVisibility(line.isEmpty() ? View.GONE : View.VISIBLE);
        handler.postDelayed(this::tick, 1000);
    }

    private String workoutTitle(String json) {
        if (json == null) return "Your workout is saved on this phone";
        try {
            JSONObject draft = new JSONObject(json).optJSONObject("draft");
            String name = draft == null ? "" : draft.optString("name", "").trim();
            return name.isEmpty() ? "Your workout is saved on this phone" : name;
        } catch (Exception e) {
            return "Your workout is saved on this phone";
        }
    }

    private String summary(String json) {
        if (json == null) return "";
        try {
            JSONObject root = new JSONObject(json);
            JSONObject draft = root.optJSONObject("draft");
            JSONArray exercises = draft == null ? null : draft.optJSONArray("exercises");
            int done = 0;
            for (int i = 0; exercises != null && i < exercises.length(); i++) {
                JSONArray sets = exercises.optJSONObject(i) == null ? null : exercises.optJSONObject(i).optJSONArray("sets");
                for (int j = 0; sets != null && j < sets.length(); j++) if (sets.optJSONObject(j).optBoolean("done")) done++;
            }
            JSONArray operations = root.optJSONArray("operations");
            int pending = operations == null ? 0 : operations.length();
            String sets = done == 1 ? "1 set completed" : done + " sets completed";
            String sync = pending == 0 ? "Everything is synced." : pending == 1 ? "1 change waiting to sync." : pending + " changes waiting to sync.";
            return sets + " · " + sync;
        } catch (Exception e) {
            return "";
        }
    }

    private TextView text(String value, int sizeSp, int color, int gravity) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(sizeSp);
        view.setTextColor(ContextCompat.getColor(this, color));
        view.setGravity(gravity);
        view.setLineSpacing(0f, 1.3f);
        return view;
    }

    private GradientDrawable roundedBox(int fillColorRes, int strokeColorRes, int radiusDp) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setShape(GradientDrawable.RECTANGLE);
        drawable.setCornerRadius(dp(radiusDp));
        drawable.setColor(ContextCompat.getColor(this, fillColorRes));
        drawable.setStroke(dp(1), ContextCompat.getColor(this, strokeColorRes));
        return drawable;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static String duration(long ms) {
        long seconds = Math.max(0, ms / 1000);
        return seconds >= 3600
                ? String.format(Locale.ROOT, "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60)
                : String.format(Locale.ROOT, "%d:%02d", seconds / 60, seconds % 60);
    }
}
