package com.workoutapp.wear.ui

import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import com.workoutapp.wear.ui.theme.Palette
import kotlin.math.abs

/*
 * Countdown ring and bar. Drawn here because the library's indicators animate every change themselves
 * and start over on each new value: fed a count that moves all the time, they never get under way, and
 * the rest ring stood still whatever the clock said.
 */

/** Share of the track still to go, along the bezel from [startAngle] clockwise to [endAngle]. */
@Composable
fun CountdownRing(
    progress: Float,
    modifier: Modifier = Modifier,
    color: Color = Palette.Accent,
    startAngle: Float = 270f,
    endAngle: Float = startAngle
) {
    val shown by countdownProgress(progress)
    Canvas(modifier) {
        val sweep = ((endAngle - startAngle + 360f) % 360f).let { if (it == 0f) 360f else it }
        val width = COUNTDOWN_STROKE.toPx()
        val corner = Offset(width / 2, width / 2)
        val arc = Size(size.width - width, size.height - width)
        val stroke = Stroke(width, cap = StrokeCap.Round)
        drawArc(Palette.SurfaceRaised, startAngle, sweep, useCenter = false, topLeft = corner, size = arc, style = stroke)
        if (shown > 0f) drawArc(color, startAngle, sweep * shown, useCenter = false, topLeft = corner, size = arc, style = stroke)
    }
}

/** The same countdown as a line, for square faces. */
@Composable
fun CountdownBar(progress: Float, modifier: Modifier = Modifier, color: Color = Palette.Accent) {
    val shown by countdownProgress(progress)
    Canvas(modifier.height(COUNTDOWN_STROKE)) {
        val inset = size.height / 2
        val length = size.width - size.height
        drawLine(Palette.SurfaceRaised, Offset(inset, inset), Offset(inset + length, inset), size.height, StrokeCap.Round)
        if (shown > 0f) drawLine(color, Offset(inset, inset), Offset(inset + length * shown, inset), size.height, StrokeCap.Round)
    }
}

/**
 * [target] as drawn: a −30 or +30 glides there, an ordinary second is drawn once. A glide for every second
 * looks much the same and has the watch draw some fifteen frames in place of one, all rest long.
 */
@Composable
private fun countdownProgress(target: Float): State<Float> {
    val last = remember { floatArrayOf(target) }
    val spec: AnimationSpec<Float> = if (abs(target - last[0]) > TICK_SHARE) tween(STEP_MS) else snap()
    SideEffect { last[0] = target }
    return animateFloatAsState(target, spec, label = "countdown")
}

private val COUNTDOWN_STROKE = 4.dp
private const val STEP_MS = 250
/** More of the track than one second of any usual rest covers, and less than thirty seconds does. */
private const val TICK_SHARE = 0.04f
