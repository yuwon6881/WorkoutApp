package com.workoutapp.wear.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CountdownProgressTest {
    private val endsAt = 1_700_000_090_000L

    @Test
    fun aRestPlacedAgainOnWakeIsDrawnInPlace() {
        assertFalse(glidesBetween(endsAt, endsAt))
        assertFalse("A re-measured clock moves the deadline a fraction of a second", glidesBetween(endsAt, endsAt + 400))
        assertFalse(glidesBetween(endsAt, endsAt - 1_200))
    }

    @Test
    fun aChangeTheLifterMadeGlides() {
        assertTrue("+30", glidesBetween(endsAt, endsAt + 30_000))
        assertTrue("−30", glidesBetween(endsAt, endsAt - 30_000))
        assertTrue("A new rest", glidesBetween(null, endsAt))
        assertTrue("A skipped rest", glidesBetween(endsAt, null))
    }
}
