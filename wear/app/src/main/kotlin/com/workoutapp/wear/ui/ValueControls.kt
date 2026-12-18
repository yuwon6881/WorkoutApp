package com.workoutapp.wear.ui

import android.os.Build
import android.os.SystemClock
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.rotary.onRotaryScrollEvent
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.InputDeviceCompat
import androidx.core.view.ScrollFeedbackProviderCompat
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.EdgeButton
import androidx.wear.compose.material3.EdgeButtonSize
import androidx.wear.compose.material3.FilledTonalIconButton
import androidx.wear.compose.material3.IconButtonDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.R
import com.workoutapp.wear.ui.theme.Palette

@Composable
private fun StepButton(increase: Boolean, name: String, enabled: Boolean, onClick: () -> Unit) {
    FilledTonalIconButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.size(STEP_BUTTON_DP.dp),
        colors = IconButtonDefaults.filledTonalIconButtonColors(containerColor = Palette.SurfaceHover, contentColor = Palette.Text)
    ) {
        WearIcon(
            if (increase) R.drawable.ic_plus else R.drawable.ic_minus,
            contentDescription = "${if (increase) "Increase" else "Decrease"} $name",
            modifier = Modifier.size(IconButtonDefaults.SmallIconSize)
        )
    }
}

/** The value as a button: the keypad mark says it can be typed as well as stepped. */
@Composable
private fun TypeableValue(name: String, onType: () -> Unit, number: @Composable () -> Unit) {
    Column(
        Modifier
            .clip(RoundedCornerShape(14.dp))
            .background(Palette.SurfaceRaised)
            .clickable(role = Role.Button, onClickLabel = "Type ${name.lowercase()}", onClick = onType)
            .heightIn(min = 56.dp)
            .padding(horizontal = 4.dp, vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        number()
        WearIcon(R.drawable.ic_keypad, null, Modifier.padding(top = 2.dp).size(12.dp), tint = Palette.Accent)
    }
}

/**
 * Full-screen editor for bigger changes: the crown steps the value one increment per detent-sized
 * turn using the platform rotary scroll feedback API ([ScrollFeedbackProviderCompat] on Wear OS 5+,
 * the same mechanism Wear Compose scrolling lists use, and [HapticFeedbackConstants.CLOCK_TICK] on
 * older watches), the flanking buttons step by touch, and Done or back returns to the set.
 */
@Composable
fun ValueAdjuster(
    title: String,
    value: String,
    caption: String,
    canDecrease: Boolean,
    onStep: (increase: Boolean) -> Boolean,
    onDone: () -> Unit,
    valueColor: Color = Palette.Text,
    canIncrease: Boolean = true,
    onType: (() -> Unit)? = null
) {
    val haptics = LocalHapticFeedback.current
    val context = LocalContext.current
    val view = LocalView.current
    val scrollFeedback = remember(view) { ScrollFeedbackProviderCompat.createProvider(view) }
    val stepPx = with(LocalDensity.current) { ROTARY_STEP.toPx() }
    val latestOnStep by rememberUpdatedState(onStep)
    // Rotating bezels (Galaxy Watch) report one large event per click; stepping once per event keeps
    // one click equal to one increment instead of skipping values.
    val lowResolutionInput = remember(context) { context.packageManager.hasSystemFeature(LOW_RES_ROTARY_FEATURE) }
    val focusRequester = remember { FocusRequester() }
    val accumulated = remember { floatArrayOf(0f) }
    val lastHapticAtMs = remember { longArrayOf(0L) }
    val lastLimitDirection = remember { arrayOf<Boolean?>(null) }

    fun pulseRotaryStep(inputDeviceId: Int) {
        lastLimitDirection[0] = null
        val now = SystemClock.uptimeMillis()
        if (now - lastHapticAtMs[0] < ROTARY_HAPTIC_MIN_INTERVAL_MS) return
        lastHapticAtMs[0] = now
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            scrollFeedback.onSnapToItem(inputDeviceId, InputDeviceCompat.SOURCE_ROTARY_ENCODER, MotionEvent.AXIS_SCROLL)
        } else {
            view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
        }
    }

    fun pulseRotaryLimit(inputDeviceId: Int, isStart: Boolean) {
        if (lastLimitDirection[0] == isStart) return
        lastLimitDirection[0] = isStart
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            scrollFeedback.onScrollLimit(inputDeviceId, InputDeviceCompat.SOURCE_ROTARY_ENCODER, MotionEvent.AXIS_SCROLL, isStart)
        }
    }

    fun press(increase: Boolean) {
        if (onStep(increase)) haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
    }
    BackHandler(onBack = onDone)
    LaunchedEffect(Unit) { focusRequester.requestFocus() }
    ScreenScaffold {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Palette.Background)
                .onRotaryScrollEvent { event ->
                    val pixels = event.verticalScrollPixels
                    if (lowResolutionInput) {
                        if (pixels != 0f) {
                            val increase = pixels > 0f
                            if (latestOnStep(increase)) pulseRotaryStep(event.inputDeviceId)
                            else pulseRotaryLimit(event.inputDeviceId, !increase)
                        }
                        return@onRotaryScrollEvent true
                    }
                    accumulated[0] += pixels
                    var stepped = false
                    var hitLimitStart: Boolean? = null
                    while (accumulated[0] >= stepPx || accumulated[0] <= -stepPx) {
                        val increase = accumulated[0] > 0f
                        // At either end the rest of the turn is dropped, so turning back answers at once.
                        if (!latestOnStep(increase)) {
                            accumulated[0] = 0f
                            hitLimitStart = !increase
                            break
                        }
                        accumulated[0] += if (increase) -stepPx else stepPx
                        stepped = true
                    }
                    if (stepped) pulseRotaryStep(event.inputDeviceId)
                    else if (hitLimitStart != null) pulseRotaryLimit(event.inputDeviceId, hitLimitStart)
                    true
                }
                .focusRequester(focusRequester)
                .focusable(),
            contentAlignment = Alignment.Center
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(top = timeTextAllowance(), bottom = 26.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(title, style = MaterialTheme.typography.labelSmall, color = Palette.Muted)
                Row(
                    modifier = Modifier.padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(STEP_GAP_DP.dp)
                ) {
                    StepButton(increase = false, name = title, enabled = canDecrease) { press(false) }
                    val tunedFontSize = editorNumeralSp(value, typeable = onType != null).sp
                    val number: @Composable () -> Unit = { Text(
                        value,
                        modifier = Modifier.widthIn(min = 48.dp),
                        style = MaterialTheme.typography.numeralMedium.copy(
                            fontSize = tunedFontSize, lineHeight = (tunedFontSize.value + 4).sp
                        ),
                        color = valueColor,
                        textAlign = TextAlign.Center,
                        maxLines = 1
                    ) }
                    if (onType == null) number() else TypeableValue(title, onType, number)
                    StepButton(increase = true, name = title, enabled = canIncrease) { press(true) }
                }
                // "kg · suggested · last 80 kg × 8" steps down gracefully where the whole caption does not fit.
                val captionParts = caption.split(" · ")
                val captionForms = buildList {
                    add(caption)
                    if (captionParts.size > 2) {
                        add("${captionParts.first()} · ${captionParts.last()}")
                        add(captionParts.take(2).joinToString(" · "))
                    }
                    if (captionParts.size > 1) add(captionParts.last())
                    add(captionParts.first())
                }.distinct()
                FittedText(
                    captionForms,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.sp, lineHeight = 14.sp),
                    color = Palette.Muted,
                    textAlign = TextAlign.Center
                )
            }
            EdgeButton(
                onClick = onDone,
                modifier = Modifier.align(Alignment.BottomCenter),
                buttonSize = EdgeButtonSize.ExtraSmall
            ) {
                WearIcon(R.drawable.ic_check, "Done", Modifier.size(ButtonDefaults.SmallIconSize))
            }
        }
    }
}

/** The largest numeral that leaves both step buttons whole on this face, in steps coarse enough not to flicker as it turns. */
@Composable
private fun editorNumeralSp(value: String, typeable: Boolean): Float {
    val config = LocalConfiguration.current
    val room = config.screenWidthDp - 2 * STEP_BUTTON_DP - 2 * STEP_GAP_DP - 2 * EDITOR_MARGIN_DP - if (typeable) 12f else 0f
    return rememberSharedNumeralSp(listOf(NumeralSlot(value, room)), MaterialTheme.typography.numeralMedium, largest = 32f, smallest = 14f, step = 2f)
}

private const val STEP_BUTTON_DP = 48f
private const val STEP_GAP_DP = 4f
private const val EDITOR_MARGIN_DP = 5f
private val ROTARY_STEP = 36.dp
private const val ROTARY_HAPTIC_MIN_INTERVAL_MS = 55L
private const val LOW_RES_ROTARY_FEATURE = "android.hardware.rotaryencoder.lowres"
