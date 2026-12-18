package com.workoutapp.wear.service

import org.junit.Assert.assertEquals
import org.junit.Test

class PhoneWakeTimingTest {
    @Test
    fun `completing an alert does not restart the follow window`() {
        assertEquals(120_000L, PhoneCheckTiming.wakeDurationMs(0, null))
        assertEquals(30_000L, PhoneCheckTiming.wakeDurationMs(90_000, null))
        assertEquals(0L, PhoneCheckTiming.wakeDurationMs(150_000, null))
    }

    @Test
    fun `an alert extends the wake window but a paused workout alone does not`() {
        assertEquals(190_000L, PhoneCheckTiming.wakeDurationMs(15_000, 180_000))
        assertEquals(0L, PhoneCheckTiming.wakeDurationMs(null, null))
    }
}