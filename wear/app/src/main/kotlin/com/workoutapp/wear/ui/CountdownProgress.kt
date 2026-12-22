package com.workoutapp.wear.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import com.workoutapp.wear.ui.theme.Palette

/*
 * Countdown ring and bar, and how far a countdown stands. Drawn here because the library's indicators animate every change themselves
 * and start over on each new value: fed a count that moves all the time, they never get under way, and
 * the countdown stood still whatever the clock said.
 */

/** Share of the time still to go, around the bezel clockwise from the top. */
@Composable
fun CountdownRing(progress: Float, modifier: Modifier = Modifier) {
    Canvas(modifier) {
        val width = COUNTDOWN_STROKE.toPx()
        val corner = Offset(width / 2, width / 2)
        val arc = Size(size.width - width, size.height - width)
        val stroke = Stroke(width, cap = StrokeCap.Round)
        drawArc(Palette.SurfaceRaised, 270f, 360f, useCenter = false, topLeft = corner, size = arc, style = stroke)
        if (progress > 0f) drawArc(Palette.Accent, 270f, 360f * progress, useCenter = false, topLeft = corner, size = arc, style = stroke)
    }
}

/** The same countdown as a line, for square faces. */
@Composable
fun CountdownBar(progress: Float, modifier: Modifier = Modifier) {
    Canvas(modifier.height(COUNTDOWN_STROKE)) {
        val inset = size.height / 2
        val length = size.width - size.height
        drawLine(Palette.SurfaceRaised, Offset(inset, inset), Offset(inset + length, inset), size.height, StrokeCap.Round)
        if (progress > 0f) drawLine(Palette.Accent, Offset(inset, inset), Offset(inset + length * progress, inset), size.height, StrokeCap.Round)
    }
}

/**
 * [target] as drawn: a −30 or +30 glides there, while an ordinary second or screen wake draws [target]
 * directly on the same frame with no coroutine hop or animation overhead. What tells them apart is the
 * deadline moving, not the size of the step: one second of a short rest is a large one.
 */
@Composable
internal fun countdownProgress(target: Float, endsAtEpochMs: Long?): Float {
    val animatable = remember { Animatable(target) }
    val lastEndsAt = remember { arrayOf(endsAtEpochMs) }
    val lastShown = remember { floatArrayOf(target) }
    val deadlineChanged = glidesBetween(lastEndsAt[0], endsAtEpochMs)
    val startFrom = lastShown[0]
    // Read both unconditionally so Compose subscribes to the glide even on the frame that starts it.
    val animated = animatable.value
    val running = animatable.isRunning
    val shown = when {
        deadlineChanged -> startFrom
        running -> animated
        else -> target
    }
    SideEffect {
        lastEndsAt[0] = endsAtEpochMs
        lastShown[0] = shown
    }
    LaunchedEffect(endsAtEpochMs) {
        if (deadlineChanged && startFrom != target) {
            animatable.snapTo(startFrom)
            animatable.animateTo(target, tween(STEP_MS))
        }
    }
    return shown
}

/**
 * Whether a moved deadline is one the lifter made (−30, +30, a new rest), which glides. Waking the
 * watch re-reads the rest and places the same deadline again on this watch's clock, a fraction of a
 * second off; that is drawn in place, or the fill would sweep on every wake.
 */
internal fun glidesBetween(previousEndsAtMs: Long?, endsAtMs: Long?): Boolean =
    previousEndsAtMs != endsAtMs && (previousEndsAtMs == null || endsAtMs == null ||
        kotlin.math.abs(endsAtMs - previousEndsAtMs) >= REPLACED_DEADLINE_MS)

private val COUNTDOWN_STROKE = 4.dp
/** Under this, a moved deadline is the same rest placed again; the smallest change a lifter makes is 30 s. */
private const val REPLACED_DEADLINE_MS = 5_000L
private const val STEP_MS = 250
