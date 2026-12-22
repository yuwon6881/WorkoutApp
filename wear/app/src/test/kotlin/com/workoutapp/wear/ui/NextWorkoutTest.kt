package com.workoutapp.wear.ui

import com.workoutapp.wear.data.NextWorkout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NextWorkoutTest {
    @Test
    fun `the next workout is described by its week and size`() {
        assertEquals("Week 3 · 6 exercises", nextWorkoutDetail(NextWorkout("t", "Upper", 3, 6)))
        assertEquals("1 exercise", nextWorkoutDetail(NextWorkout("t", "Push", null, 1)))
    }

    @Test
    fun `a second tap on Finish does not start the workout that takes its place`() {
        assertFalse(isForThisScreen(shownAtMs = 1_000, tappedAtMs = 1_300))
        assertTrue(isForThisScreen(shownAtMs = 1_000, tappedAtMs = 1_700))
    }
}
