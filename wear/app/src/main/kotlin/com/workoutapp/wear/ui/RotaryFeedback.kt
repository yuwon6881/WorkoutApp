package com.workoutapp.wear.ui

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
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
 * button tick.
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
    val platform = remember(view) { ListRotaryFeedback(view) }
    return override ?: platform
}

/**
 * The effects Wear Compose's scrolling lists play for the crown (`androidx.wear.compose.foundation.rotary`,
 * whose handler is internal), so a value editor feels like the overview list. From Android 15 that is
 * the platform's scroll feedback, which also follows the watch's own setting for that crown; before
 * that, the effects the library picks for each watch family. The clock tick played here before felt
 * nothing like the list on those watches.
 */
private class ListRotaryFeedback(private val view: View) : RotaryFeedback {
    private val platform = ScrollFeedbackProviderCompat.createProvider(view)
    private val legacy: RotaryEffects? by lazy { legacyRotaryEffects(view.context) }

    override fun step(inputDeviceId: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            // The list reports the pixels it scrolled and the platform ticks once per spacing it crosses, at
            // most once a report. A step reports more than any spacing, so each value change is one list tick.
            platform.onScrollProgress(inputDeviceId, InputDeviceCompat.SOURCE_ROTARY_ENCODER, MotionEvent.AXIS_SCROLL, STEP_PROGRESS_PX)
        } else {
            legacy?.tick?.let(view::performHapticFeedback)
        }
    }

    override fun limit(inputDeviceId: Int, isStart: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            platform.onScrollLimit(inputDeviceId, InputDeviceCompat.SOURCE_ROTARY_ENCODER, MotionEvent.AXIS_SCROLL, isStart)
        } else {
            legacy?.limit?.let(view::performHapticFeedback)
        }
    }
}

/** One watch family's crown effects, as `View.performHapticFeedback` constants. */
data class RotaryEffects(val tick: Int?, val limit: Int?)

/** What sets the effects apart before Android 15, read once from the watch. */
data class WatchFamily(
    val sdk: Int,
    val manufacturer: String,
    val model: String,
    val wearPlatformMr: Int?,
    val wearSdk: RotaryEffects?
)

/** Mirrors the library's order: the Wear SDK's own effects, then Galaxy Watch, Wear OS 3.5, Wear OS 4, else none. */
fun rotaryEffectsFor(watch: WatchFamily): RotaryEffects? = when {
    watch.wearSdk != null -> watch.wearSdk
    watch.manufacturer.contains("Samsung", ignoreCase = true) && GALAXY_MODEL.matches(watch.model) ->
        RotaryEffects(tick = 101, limit = 50107)
    watch.sdk == 30 && (watch.wearPlatformMr ?: 0) >= 5 -> RotaryEffects(tick = 10002, limit = 10003)
    watch.sdk == 33 -> RotaryEffects(tick = 18, limit = 20)
    else -> null
}

private fun legacyRotaryEffects(context: Context): RotaryEffects? = rotaryEffectsFor(
    WatchFamily(
        sdk = Build.VERSION.SDK_INT,
        manufacturer = Build.MANUFACTURER.orEmpty(),
        model = Build.MODEL.orEmpty(),
        wearPlatformMr = runCatching {
            Settings.Global.getString(context.contentResolver, "wear_platform_mr_number")?.toIntOrNull()
        }.getOrNull(),
        wearSdk = wearSdkEffects(context)
    )
)

/** The Wear SDK (`wear-sdk`, declared by Wear Compose) names the effects itself from Android 14 watches. */
private fun wearSdkEffects(context: Context): RotaryEffects? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return null
    if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_WATCH)) return null
    if (Build.FINGERPRINT.equals("robolectric", ignoreCase = true)) return null
    return runCatching {
        val constants = Class.forName("com.google.wear.input.WearHapticFeedbackConstants")
        fun read(name: String) = constants.getMethod(name).invoke(null) as Int
        RotaryEffects(tick = read("getScrollTick"), limit = read("getScrollLimit"))
    }.getOrNull()
}

private val GALAXY_MODEL = Regex("^SM-R.*$")
private const val STEP_PROGRESS_PX = 100_000
