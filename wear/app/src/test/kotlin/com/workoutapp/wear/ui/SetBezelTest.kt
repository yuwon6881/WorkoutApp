package com.workoutapp.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SetBezelTest {
    @Test
    fun marksShareTheOpenRingWithEvenGaps() {
        val marks = bezelSegments(4)
        assertEquals(4, marks.size)
        assertEquals(135f, marks.first().startAngle, 0.001f)
        assertEquals(405f, marks.last().run { startAngle + sweep }, 0.001f)
        marks.zipWithNext { a, b -> assertEquals(4f, b.startAngle - (a.startAngle + a.sweep), 0.001f) }
        assertEquals(1, marks.map { it.sweep }.distinct().size)
    }

    @Test
    fun oneSetFillsTheRingAndNoSetsDrawNothing() {
        assertEquals(listOf(BezelSegment(135f, 270f)), bezelSegments(1))
        assertTrue(bezelSegments(0).isEmpty())
    }

    @Test
    fun manySetsJoinIntoOneLineInsteadOfVanishing() {
        val marks = bezelSegments(60)
        assertTrue(marks.all { it.sweep > 0f })
        assertEquals(405f, marks.last().run { startAngle + sweep }, 0.01f)
    }
}
