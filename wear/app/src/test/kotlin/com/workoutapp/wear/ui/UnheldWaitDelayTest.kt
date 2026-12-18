package com.workoutapp.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/** A held wait that keeps failing while the reads around it succeed backs off instead of asking every second. */
class UnheldWaitDelayTest {
    @Test
    fun backsOffAfterRepeatedFailures() {
        assertEquals(2_000L, unheldWaitDelayMs(1))
        assertEquals(10_000L, unheldWaitDelayMs(2))
        assertEquals(30_000L, unheldWaitDelayMs(3))
        assertEquals(30_000L, unheldWaitDelayMs(20))
    }
}
