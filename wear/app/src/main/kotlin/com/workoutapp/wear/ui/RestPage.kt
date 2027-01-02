package com.workoutapp.wear.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.TextUnit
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
import androidx.wear.compose.material3.TimeText
import androidx.wear.compose.material3.TimeTextDefaults
import androidx.wear.compose.material3.timeTextCurvedText
import com.workoutapp.wear.ui.theme.Palette

/**
 * Full-screen rest countdown. The face itself is the timer: an iris fill as high as the time left sinks
 * toward the bottom, so how much rest remains is seen from across the rack without reading a digit. It
 * drains toward the deadline persisted in the snapshot against its total duration, so it stays accurate
 * across recreation and page swipes. The buttons sit over it, dark on either colour.
 */
@Composable
fun RestPage(
    restEndsAtEpochMs: Long,
    restDurationMs: Long? = null,
    restGeneration: String?,
    now: () -> Long,
    nextUp: NextUp?,
    busy: Boolean,
    onExtend: () -> Unit,
    onShorten: () -> Unit,
    onSkip: () -> Unit
) {
    // What was left when this rest was first drawn, for a rest that arrived without its length.
    val firstLeftMs = remember(restGeneration, restEndsAtEpochMs) {
        Snapshot.withoutReadObservation { (restEndsAtEpochMs - now()).coerceAtLeast(1) }
    }
    // Stepped once a second with the clock, so the watch can sleep between ticks.
    val progress: () -> Float = remember(now, restEndsAtEpochMs, restDurationMs, firstLeftMs) {
        {
            val leftMs = (restEndsAtEpochMs - now()).coerceAtLeast(0)
            restProgress(leftMs, restDurationMs?.takeIf { it > 0 }?.coerceAtLeast(leftMs) ?: firstLeftMs)
        }
    }
    val haptics = LocalHapticFeedback.current
    val adjust = { change: () -> Unit ->
        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
        change()
    }
    val finished by remember(now, restEndsAtEpochMs) { derivedStateOf { remainingSeconds(restEndsAtEpochMs, now()) == 0L } }
    val config = LocalConfiguration.current
    val compact = config.screenWidthDp < COMPACT_WATCH_DP
    val shortScreen = config.screenHeightDp <= SHORT_WATCH_DP
    // On a small face at large text the next-set line pushes the countdown into the clock and the
    // ±30 buttons into Skip; the overview page still names the next set.
    val showNextUp = !(largeText() && (compact || shortScreen))
    val clockSize = when {
        largeText() -> 34.sp
        shortScreen -> 36.sp
        compact -> 40.sp
        else -> 54.sp
    }
    ScreenScaffold(timeText = { RestTimeText(progress, restEndsAtEpochMs) }) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CountdownFace(progress, restEndsAtEpochMs, Modifier.fillMaxSize()) {
                val rowGap = if (shortScreen) 2.dp else if (compact) 3.dp else 4.dp
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        // Large system text grows the TimeText clock; without the allowance it touches the countdown.
                        .padding(top = (if (compact && !shortScreen) 22.dp else 18.dp) + timeTextAllowance(), bottom = if (shortScreen) 50.dp else 64.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(rowGap, Alignment.CenterVertically)
                ) {
                    Inked { onFill ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(rowGap)) {
                            RestClock(restEndsAtEpochMs, now, clockSize, if (finished) Palette.Teal else if (onFill) Palette.OnAccent else Palette.Text)
                            if (nextUp != null && showNextUp) NextUpLines(nextUp, compact, shortScreen, onFill)
                        }
                    }
                    // Dark on either side of the fill, so they need no second colour.
                    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                        RestAdjustButton("−30", "Take 30 seconds off the rest", enabled = !busy && !finished, onClick = { adjust(onShorten) })
                        RestAdjustButton("+30", "Add 30 seconds of rest", enabled = !busy, onClick = { adjust(onExtend) })
                    }
                }
            }
            EdgeButton(
                onClick = { adjust(onSkip) },
                enabled = !busy,
                modifier = Modifier.align(Alignment.BottomCenter),
                buttonSize = if (shortScreen) EdgeButtonSize.ExtraSmall else EdgeButtonSize.Small,
                // Cutting a rest short is not the next thing to do, so only its end takes the accent.
                colors = if (finished) ButtonDefaults.buttonColors()
                    else ButtonDefaults.buttonColors(containerColor = Palette.SurfaceHover, contentColor = Palette.Text)
            ) {
                EdgeLabel(if (finished) "Continue" else "Skip")
            }
        }
    }
}

@Composable
private fun RestClock(endsAtEpochMs: Long, now: () -> Long, size: TextUnit, color: Color) {
    Text(
        formatClock(remainingSeconds(endsAtEpochMs, now())),
        modifier = Modifier
            .height(with(LocalDensity.current) { (size * DIGIT_HEIGHT).toDp() })
            .wrapContentHeight(unbounded = true),
        style = MaterialTheme.typography.numeralMedium.copy(fontSize = size, lineHeight = size * 1.1f),
        color = color
    )
}

/**
 * The time of day, turning to ink where the fill stands behind it. It has no backing of its own: nothing
 * scrolls under it here, and the backing's curved edge cut the tops off the countdown on a small face.
 */
@Composable
private fun RestTimeText(progress: () -> Float, endsAtEpochMs: Long) {
    val level = countdownProgress(progress(), endsAtEpochMs)
    FaceClock(Palette.Muted, Modifier.drawWithContent {
        clipRect(bottom = size.height * (1f - level)) { this@drawWithContent.drawContent() }
    })
    if (level > 0f) FaceClock(Palette.OnAccent, Modifier.clearAndSetSemantics {}.drawWithContent {
        clipRect(top = size.height * (1f - level)) { this@drawWithContent.drawContent() }
    })
}

@Composable
private fun FaceClock(color: Color, modifier: Modifier) {
    val style = TimeTextDefaults.timeTextStyle(color = color)
    Box(modifier.fillMaxSize()) {
        TimeText(backgroundColor = Color.Transparent) { time -> timeTextCurvedText(time, style) }
    }
}

/**
 * What comes after the rest: the exercise, then its set and load. A small face has room for one line: the exercise
 * where the rest leads to another one, else the set and load.
 */
@Composable
private fun NextUpLines(nextUp: NextUp, compact: Boolean, shortScreen: Boolean, onFill: Boolean) {
    val ink = if (onFill) Palette.OnAccent else Palette.Text
    val style = MaterialTheme.typography.labelSmall.copy(
        fontSize = if (shortScreen) 12.sp else 13.sp,
        lineHeight = if (shortScreen) 14.sp else 16.sp
    )
    val spokenLoad = nextUp.loadDetail ?: nextUp.workingLoadDetail?.let { "working $it" }
    val spoken = listOfNotNull("Next up: ${nextUp.exerciseName}", nextUp.detail, spokenLoad).joinToString(", ")
    val named = !compact || nextUp.changesExercise
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        // A name too long for the line scrolls through: which exercise to walk to is what a rest is asked for most.
        if (named) FittedText(
            listOf(nextUp.exerciseName),
            // Alone on a small face it speaks for the set line too.
            modifier = if (compact) Modifier.widthIn(max = 150.dp).semantics { contentDescription = spoken } else Modifier.widthIn(max = 180.dp),
            style = style.copy(fontWeight = FontWeight.SemiBold),
            color = ink,
            textAlign = TextAlign.Center,
            scrollWhenTooLong = true
        )
        if (!compact || !named) FittedText(
            nextUp.detailForms(compact),
            modifier = Modifier.widthIn(max = if (compact) 160.dp else 188.dp).semantics { contentDescription = spoken },
            style = style,
            color = if (compact || onFill) ink else Palette.Muted,
            textAlign = TextAlign.Center
        )
    }
}

@Composable
private fun RestAdjustButton(label: String, description: String, enabled: Boolean, onClick: () -> Unit) {
    FilledTonalIconButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.requiredSize(48.dp).semantics { contentDescription = description },
        colors = IconButtonDefaults.filledTonalIconButtonColors(containerColor = Palette.SurfaceHover, contentColor = Palette.Text)
    ) {
        Text(label, style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold))
    }
}

/** Share of the type size the clock takes up: digits have no descenders, and the room under them goes to the buttons. */
private const val DIGIT_HEIGHT = 0.84f
// Below this width (for example 40 mm faces) the large numerals push the rest controls into the bezel.
private const val COMPACT_WATCH_DP = 200
private const val SHORT_WATCH_DP = 180
