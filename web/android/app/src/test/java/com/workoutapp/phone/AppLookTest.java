package com.workoutapp.phone;

import static org.junit.Assert.*;
import android.app.Activity;
import android.graphics.drawable.ColorDrawable;
import android.os.Looper;
import android.util.TypedValue;
import android.view.View;
import androidx.core.view.WindowCompat;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class AppLookTest {
    private Activity activity;

    @Before public void open() { activity = Robolectric.buildActivity(Activity.class).setup().get(); }

    private int windowColor() { return ((ColorDrawable) activity.getWindow().getDecorView().getBackground()).getColor(); }
    private int themeColor() {
        TypedValue value = new TypedValue();
        activity.getTheme().resolveAttribute(android.R.attr.windowBackground, value, true);
        return value.data;
    }
    private boolean darkIcons() {
        return WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView()).isAppearanceLightNavigationBars();
    }

    @Test @Config(qualifiers = "night") public void aLaunchBeforeAnyChoiceFollowsTheDarkPhone() {
        assertFalse(AppLook.isLight(activity));
    }

    @Test @Config(qualifiers = "notnight") public void aLaunchBeforeAnyChoiceFollowsTheLightPhone() {
        assertTrue(AppLook.isLight(activity));
    }

    @Test @Config(qualifiers = "night") public void theChosenThemeIsThereFromTheFirstFrameOfTheNextLaunch() {
        AppLook.remember(activity, true);
        assertTrue(darkIcons());

        Activity next = Robolectric.buildActivity(Activity.class).setup().get();
        View page = new View(next);
        next.setContentView(page);
        AppLook.dress(next, page);
        Shadows.shadowOf(Looper.getMainLooper()).idle();
        activity = next;
        assertEquals(0xFFF4F4F1, windowColor());
        assertEquals(0xFFF4F4F1, ((ColorDrawable) page.getBackground()).getColor());
        assertTrue(darkIcons());

        AppLook.remember(next, false);
        assertEquals(0xFF09090C, windowColor());
        assertEquals(0xFF09090C, themeColor());
        assertFalse(darkIcons());
    }
}
