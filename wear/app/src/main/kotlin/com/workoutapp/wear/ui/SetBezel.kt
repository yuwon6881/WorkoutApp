package com.workoutapp.wear.ui

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import com.workoutapp.wear.ui.theme.Palette
import kotlin.math.asin

/** One mark of the bezel, clockwise from the lower left. */
data class BezelSegment(val startAngle: Float, val sweep: Float)

/**
 * The exercise's sets as marks around a round face, one per set, open at the bottom where the Log action
 * sits. [gap] degrees part them; past [MAX_BEZEL_MARKS] sets they would be dots, so they join into one line.
 */
fun bezelSegments(count: Int, gap: Float = BEZEL_GAP): List<BezelSegment> {
    if (count <= 0) return emptyList()
    val parted = if (count > MAX_BEZEL_MARKS) 0f else gap
    val sweep = (BEZEL_SWEEP - parted * (count - 1)) / count
    return List(count) { BezelSegment(BEZEL_START + it * (sweep + parted), sweep) }
}

/**
 * Logged sets in [color], the one being lifted brighter than those still to come. The ring opens at the top
 * for the time of day. Decorative: the page says "Set 2 of 4".
 */
@Composable
fun SetBezel(done: Int, count: Int, modifier: Modifier = Modifier, color: Color = Palette.Accent) {
    Canvas(modifier) {
        val width = BEZEL_STROKE.toPx()
        val corner = Offset(width / 2, width / 2)
        val arc = Size(size.width - width, size.height - width)
        val clock = Math.toDegrees(asin((CLOCK_HALF_WIDTH.toPx() * fontScale / arc.width * 2).coerceAtMost(1f)).toDouble()).toFloat()
        fun mark(tone: Color, from: Float, to: Float) {
            if (to > from) drawArc(tone, from, to - from, useCenter = false, topLeft = corner, size = arc, style = Stroke(width, cap = StrokeCap.Butt))
        }
        bezelSegments(count).forEachIndexed { index, segment ->
            val tone = when {
                index < done -> color
                index == done -> Palette.BorderHover
                else -> Palette.SurfaceHover
            }
            val end = segment.startAngle + segment.sweep
            mark(tone, segment.startAngle, end.coerceAtMost(TOP - clock))
            mark(tone, segment.startAngle.coerceAtLeast(TOP + clock), end)
        }
    }
}

private val BEZEL_STROKE = 5.dp
/** Half of "12:45" as the clock draws it, with a little air. */
private val CLOCK_HALF_WIDTH = 28.dp
private const val TOP = 270f
private const val BEZEL_START = 135f
private const val BEZEL_SWEEP = 270f
private const val BEZEL_GAP = 4f
internal const val MAX_BEZEL_MARKS = 24
