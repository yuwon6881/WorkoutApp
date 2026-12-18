package com.workoutapp.wear.ui

import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalView
import androidx.core.view.InputDeviceCompat
import androidx.core.view.ScrollFeedbackProviderCompat

/**
 * What the wrist feels as the crown turns a value: one tick for a turn that moved it, one bump
 * when a turn meets either end. Kept apart from touch haptics so a crown turn never also plays a
 * button tick, which is what made the crown buzz twice.
 */
interface RotaryFeedback {
    fun step(inputDeviceId: Int)
    fun limit(inputDeviceId: Int, isStart: Boolean)
}

/** Replaced in tests, which count what the crown plays. */
val LocalRotaryFeedback = staticCompositionLocalOf<RotaryFeedback?> { null }

@Composable
fun rememberRotaryFeedback(): RotaryFeedback {
    val override = LocalRotaryFeedback.current
    val view = LocalView.current
    val platform = remember(view) { PlatformRotaryFeedback(view) }
    return override ?: platform
}

/**
 * The platform's own rotary haptics: [ScrollFeedbackProviderCompat] from Android 15 (Wear OS 5.1),
 * the API Wear scrolling lists use, which follows the watch's haptic settings and its crown or
 * bezel. Older watches have no such provider, so a step plays the system clock tick and an end
 * plays nothing.
 */
private class PlatformRotaryFeedback(private val view: View) : RotaryFeedback {
    private val provider = ScrollFeedbackProviderCompat.createProvider(view)

    override fun step(inputDeviceId: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            provider.onSnapToItem(inputDeviceId, InputDeviceCompat.SOURCE_ROTARY_ENCODER, MotionEvent.AXIS_SCROLL)
        } else {
            view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
        }
    }

    override fun limit(inputDeviceId: Int, isStart: Boolean) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return
        provider.onScrollLimit(inputDeviceId, InputDeviceCompat.SOURCE_ROTARY_ENCODER, MotionEvent.AXIS_SCROLL, isStart)
    }
}
