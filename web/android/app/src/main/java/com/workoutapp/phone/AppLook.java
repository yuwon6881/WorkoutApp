package com.workoutapp.phone;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.view.View;
import android.view.Window;
import androidx.annotation.ColorInt;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/// The theme the page last showed, for everything Android draws before the page is there: the window and
/// the empty WebView of a launch, the icons of both system bars and, from Android 12, the splash. Without
/// it each launch in the light theme started with a dark flash.
@SuppressWarnings("deprecation") // The bars' colours, which Android 15 stopped reading.
final class AppLook {
    private static final String PREFERENCES = "app_look";
    private static final String KEY_LIGHT = "light";

    private AppLook() {}

    /// Until the page has said, it follows the phone, as the page itself does (lib/theme.ts).
    static boolean isLight(Context context) {
        SharedPreferences saved = preferences(context);
        if (saved.contains(KEY_LIGHT)) return saved.getBoolean(KEY_LIGHT, false);
        int night = context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return night == Configuration.UI_MODE_NIGHT_NO;
    }

    @ColorInt
    static int background(Context context) {
        return ContextCompat.getColor(context, isLight(context) ? R.color.brand_bg_light : R.color.brand_bg);
    }

    /// Before the first frame of a launch.
    static void dress(Activity activity, View page) {
        int background = background(activity);
        boolean light = isLight(activity);
        dressWindow(activity, light);
        page.setBackgroundColor(background);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) activity.getWindow().setStatusBarColor(background);
        // Capacitor has queued its own look for the bars, the phone's rather than the app's; this comes after it.
        page.post(() -> dressBars(activity.getWindow(), light, background));
    }

    /// The page changed its theme: kept for the next launch, and matched by the bars now.
    static void remember(Activity activity, boolean light) {
        boolean known = preferences(activity).contains(KEY_LIGHT) && isLight(activity) == light;
        if (!known) {
            preferences(activity).edit().putBoolean(KEY_LIGHT, light).apply();
            dressWindow(activity, light);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                activity.getSplashScreen().setSplashScreenTheme(light ? R.style.AppTheme_NoActionBarLaunch_Light : 0);
            }
        }
        dressBars(activity.getWindow(), light, background(activity));
    }

    /// Through the activity's theme, because Capacitor paints the window from it again with every change to the bars.
    private static void dressWindow(Activity activity, boolean light) {
        activity.getTheme().applyStyle(light ? R.style.AppLook_Light : R.style.AppLook_Dark, true);
        activity.getWindow().setBackgroundDrawable(new ColorDrawable(background(activity)));
    }

    /// Android 15 draws the page behind both bars; before it the lower one is a strip of its own, which has
    /// to take the page's colour for dark icons to show on it. Android 7 has no dark icons for it at all.
    private static void dressBars(Window window, boolean light, @ColorInt int background) {
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        bars.setAppearanceLightStatusBars(light);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) window.setNavigationBarColor(background);
        bars.setAppearanceLightNavigationBars(light);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }
}
