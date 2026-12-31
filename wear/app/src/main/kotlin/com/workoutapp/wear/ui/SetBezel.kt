package com.workoutapp.wear.ui

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.ui.theme.Palette
import kotlin.math.abs
import kotlin.math.asin

/** One exercise on the ring: its working sets, how many are logged, and whether it is the one on the page. */
data class BezelExercise(val done: Int, val count: Int, val current: Boolean)

/** The workout as the phone's header counts it: working sets by exercise, warm-ups left out. */
fun bezelExercises(session: WorkoutSession, currentExerciseId: String): List<BezelExercise> =
    session.exercises.mapNotNull { exercise ->
        val working = exercise.sets.indices.filterNot { isWarmupSet(exercise, it) }
        if (working.isEmpty()) null
        else BezelExercise(working.count { exercise.sets[it].done }, working.size, exercise.id == currentExerciseId)
    }

/** One mark, in degrees along the ring from the lower left, with the opening for the clock left out. */
data class BezelMark(val exercise: Int, val from: Float, val to: Float)

/** Whether the workout has too many sets for a mark each, so every exercise is one bar that fills. */
fun bezelBars(exercises: List<BezelExercise>): Boolean = exercises.sumOf { it.count } > MAX_BEZEL_MARKS

/**
 * A mark per working set, or a bar per exercise where [bezelBars], over two sides of [side] degrees that meet
 * at the clock. The clock takes the gap between two marks where the sides then still match in size, because a
 * small mark cut by it would read as two sets; with only a few long marks, one runs on behind it instead.
 */
fun bezelMarks(exercises: List<BezelExercise>, side: Float): List<BezelMark> {
    val bars = bezelBars(exercises)
    val slots = exercises.flatMapIndexed { index, exercise ->
        if (bars) listOf(Slot(index, exercise.count)) else List(exercise.count) { Slot(index, 1) }
    }
    val cut = (1 until slots.size).minByOrNull { abs(unit(slots.take(it), side) - unit(slots.drop(it), side)) }
    if (cut != null) {
        val left = unit(slots.take(cut), side)
        val right = unit(slots.drop(cut), side)
        if (maxOf(left, right) <= minOf(left, right) * MATCHING_SIDES) {
            return layOut(slots.take(cut), 0f, side) + layOut(slots.drop(cut), side, side)
        }
    }
    return layOut(slots, 0f, side * 2)
}

private class Slot(val exercise: Int, val weight: Int)

/** Gaps are wider between exercises, and give way before the marks do in a workout of very many exercises. */
private fun gaps(slots: List<Slot>, length: Float): List<Float> {
    val gaps = slots.zipWithNext { a, b -> if (a.exercise == b.exercise) SET_GAP else EXERCISE_GAP }
    val fit = (length * MAX_GAP_SHARE / gaps.sum().coerceAtLeast(1f)).coerceAtMost(1f)
    return gaps.map { it * fit }
}

/** The degrees one set takes when [slots] share [length]. */
private fun unit(slots: List<Slot>, length: Float): Float = (length - gaps(slots, length).sum()) / slots.sumOf { it.weight }

private fun layOut(slots: List<Slot>, from: Float, length: Float): List<BezelMark> {
    if (slots.isEmpty()) return emptyList()
    val gaps = gaps(slots, length)
    val unit = unit(slots, length)
    var at = from
    return slots.mapIndexed { index, slot ->
        val mark = BezelMark(slot.exercise, at, at + unit * slot.weight)
        at = mark.to + (gaps.getOrNull(index) ?: 0f)
        mark
    }
}

/**
 * The whole workout around a round face, a mark per working set grouped by exercise as on the phone, open at
 * the bottom where the Log action sits and at the top for the time of day. The exercise on the page is drawn
 * thicker, with the set being lifted brighter than those to come. Warm-ups have no marks: while one is on, the
 * set it leads to is blue. The page itself says which set of this exercise it is; this says how far the workout is.
 */
@Composable
fun SetBezel(exercises: List<BezelExercise>, warmup: Boolean, modifier: Modifier = Modifier) {
    val said = "${exercises.sumOf { it.done }} of ${exercises.sumOf { it.count }} working sets logged"
    Canvas(modifier.semantics { contentDescription = said }) {
        val clock = Math.toDegrees(asin((CLOCK_HALF_WIDTH.toPx() * fontScale / size.width * 2).coerceAtMost(1f)).toDouble()).toFloat()
        val side = BEZEL_SWEEP / 2 - clock
        fun arc(tone: Color, start: Float, sweep: Float, current: Boolean) {
            if (sweep <= 0f) return
            // Both widths keep the same outer edge, so the open exercise grows inwards.
            val width = (if (current) CURRENT_STROKE else BEZEL_STROKE).toPx()
            drawArc(
                tone, start, sweep, useCenter = false, topLeft = Offset(width / 2, width / 2),
                size = Size(size.width - width, size.height - width), style = Stroke(width, cap = StrokeCap.Butt)
            )
        }
        fun mark(tone: Color, from: Float, to: Float, current: Boolean) {
            arc(tone, BEZEL_START + from, to.coerceAtMost(side) - from, current)
            val right = from.coerceAtLeast(side)
            arc(tone, BEZEL_START + clock * 2 + right, to - right, current)
        }
        val bars = bezelBars(exercises)
        bezelMarks(exercises, side).groupBy { it.exercise }.forEach { (index, marks) ->
            val exercise = exercises[index]
            if (bars) {
                val bar = marks.single()
                val filled = bar.from + (bar.to - bar.from) * exercise.done / exercise.count
                mark(Palette.BorderHover, filled, bar.to, exercise.current)
                mark(Palette.Accent, bar.from, filled, exercise.current)
            } else marks.forEachIndexed { set, place ->
                val tone = when {
                    set < exercise.done -> Palette.Accent
                    exercise.current && set == exercise.done -> if (warmup) Palette.Blue else Palette.Faint
                    else -> Palette.BorderHover
                }
                mark(tone, place.from, place.to, exercise.current)
            }
        }
    }
}

private val BEZEL_STROKE = 3.dp
private val CURRENT_STROKE = 6.dp
/** Half of "12:45" as the clock draws it, with a little air. */
private val CLOCK_HALF_WIDTH = 28.dp
private const val BEZEL_START = 135f
private const val BEZEL_SWEEP = 270f
private const val SET_GAP = 2f
private const val EXERCISE_GAP = 6f
private const val MAX_GAP_SHARE = 0.5f
/** How much longer a mark on one side may be than on the other before the difference shows. */
private const val MATCHING_SIDES = 1.35f
/** As on the phone (WorkoutSetPips.tsx): past this many sets a mark each would be a hairline. */
internal const val MAX_BEZEL_MARKS = 30
