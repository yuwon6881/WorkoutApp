package com.workoutapp.wear.ui

import android.os.SystemClock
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
        modifier = Modifier.size(48.dp),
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
 * turn, the flanking buttons do the same by touch, and Done or back returns to the set.
 */
@Composable
fun ValueAdjuster(
    title: String,
    value: String,
    caption: String,
    canDecrease: Boolean,
    onStep: (increase: Boolean) -> Unit,
    onDone: () -> Unit,
    valueColor: Color = Palette.Text,
    canIncrease: Boolean = true,
    onType: (() -> Unit)? = null
) {
    val haptics = LocalHapticFeedback.current
    val context = LocalContext.current
    val stepPx = with(LocalDensity.current) { ROTARY_STEP.toPx() }
    val latestCanIncrease by rememberUpdatedState(canIncrease)
    val latestCanDecrease by rememberUpdatedState(canDecrease)
    val latestOnStep by rememberUpdatedState(onStep)
    // Rotating bezels (Galaxy Watch) report one large event per click; stepping once per event keeps
    // one click equal to one increment instead of skipping values.
    val lowResolutionInput = remember(context) { context.packageManager.hasSystemFeature(LOW_RES_ROTARY_FEATURE) }
    val focusRequester = remember { FocusRequester() }
    val accumulated = remember { floatArrayOf(0f) }
    val lastHapticAtMs = remember { longArrayOf(0L) }
    fun pulseRotary(type: HapticFeedbackType) {
        val now = SystemClock.uptimeMillis()
        if (now - lastHapticAtMs[0] < ROTARY_HAPTIC_MIN_INTERVAL_MS) return
        lastHapticAtMs[0] = now
        haptics.performHapticFeedback(type)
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
                        val increase = pixels > 0
                        val allowed = if (increase) latestCanIncrease else latestCanDecrease
                        if (pixels != 0f && allowed) {
                            latestOnStep(increase)
                            pulseRotary(HapticFeedbackType.SegmentTick)
                        }
                        return@onRotaryScrollEvent true
                    }
                    accumulated[0] += pixels
                    var stepped = false
                    while (accumulated[0] >= stepPx || accumulated[0] <= -stepPx) {
                        val increase = accumulated[0] > 0
                        val allowed = if (increase) latestCanIncrease else latestCanDecrease
                        if (!allowed) {
                            accumulated[0] = 0f
                            break
                        }
                        accumulated[0] += if (increase) -stepPx else stepPx
                        latestOnStep(increase)
                        stepped = true
                    }
                    if (stepped) pulseRotary(HapticFeedbackType.SegmentFrequentTick)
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
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    StepButton(increase = false, name = title, enabled = canDecrease) {
                        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                        onStep(false)
                    }
                    val visual = visualNumeralLength(value)
                    val tunedFontSize = when {
                        visual > 5.0f -> 18.sp
                        visual > 4.2f -> 22.sp
                        visual > 3.5f -> 26.sp
                        visual > 2.4f -> 28.sp
                        else -> 30.sp
                    }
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
                    StepButton(increase = true, name = title, enabled = canIncrease) {
                        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                        onStep(true)
                    }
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

private val ROTARY_STEP = 36.dp
private const val ROTARY_HAPTIC_MIN_INTERVAL_MS = 55L
private const val LOW_RES_ROTARY_FEATURE = "android.hardware.rotaryencoder.lowres"
