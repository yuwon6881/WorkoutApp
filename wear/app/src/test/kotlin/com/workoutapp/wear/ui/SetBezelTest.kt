package com.workoutapp.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class SetBezelTest {
    private val side = 117f
    private fun exercises(vararg counts: Int) = counts.mapIndexed { index, count -> BezelExercise(0, count, index == 0) }
    private fun size(mark: BezelMark) = mark.to - mark.from

    @Test
    fun countsEveryExercisesWorkingSetsAndLeavesWarmupsOut() {
        // Bench opens with a warm-up, which is logged along with its first working set.
        assertEquals(
            listOf(BezelExercise(1, 4, true), BezelExercise(0, 3, false), BezelExercise(0, 3, false), BezelExercise(0, 3, false)),
            bezelExercises(FakeWorkouts.session, "bench")
        )
        assertEquals(listOf(false, true, false, false), bezelExercises(FakeWorkouts.session, "incline").map { it.current })
        assertEquals(0, bezelExercises(FakeWorkouts.warmupFirst, "bench").first().done)
    }

    @Test
    fun aMarkPerSetFillsTheRingWithWiderGapsBetweenExercises() {
        val marks = bezelMarks(exercises(4, 3, 3, 3), side)
        assertEquals(13, marks.size)
        assertEquals(0f, marks.first().from, 0.001f)
        assertEquals(side * 2, marks.last().to, 0.001f)
        val (within, between) = marks.zipWithNext().filterNot { (a, _) -> abs(a.to - side) < 0.001f }.partition { (a, b) -> a.exercise == b.exercise }
        within.forEach { (a, b) -> assertEquals(2f, b.from - a.to, 0.001f) }
        between.forEach { (a, b) -> assertEquals(6f, b.from - a.to, 0.001f) }
    }

    @Test
    fun theClockTakesAGapRatherThanCuttingASmallMark() {
        listOf(exercises(4, 3, 3, 3), exercises(5, 4, 4, 3, 3), exercises(3, 3, 3), exercises(2, 2)).forEach { workout ->
            val marks = bezelMarks(workout, side)
            assertTrue(marks.none { it.from < side - 0.001f && it.to > side + 0.001f })
            assertTrue(marks.maxOf(::size) <= marks.minOf(::size) * 1.35f)
        }
    }

    @Test
    fun aFewLongMarksStayEvenAndRunBehindTheClock() {
        assertEquals(listOf(BezelMark(0, 0f, side * 2)), bezelMarks(exercises(1), side))
        val three = bezelMarks(exercises(3), side)
        three.forEach { assertEquals(size(three.first()), size(it), 0.001f) }
        assertTrue(bezelMarks(emptyList(), side).isEmpty())
    }

    @Test
    fun aVeryLongWorkoutBecomesABarForEachExercise() {
        assertFalse(bezelBars(exercises(15, 15)))
        val workout = exercises(16, 8, 8)
        assertTrue(bezelBars(workout))
        val bars = bezelMarks(workout, side)
        assertEquals(listOf(0, 1, 2), bars.map { it.exercise })
        // A bar is as long as its exercise has sets.
        assertEquals(size(bars[1]), size(bars[2]), 0.001f)
        assertTrue(size(bars[0]) > size(bars[1]) * 1.6f)
        assertTrue(bezelMarks(exercises(*IntArray(60) { 1 }), side).all { size(it) > 0f })
    }
}
