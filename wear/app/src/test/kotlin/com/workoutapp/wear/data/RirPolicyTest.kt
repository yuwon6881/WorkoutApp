package com.workoutapp.wear.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RirPolicyTest {
    @Test
    fun `zero through four RIR map to the matching RPE complement`() {
        assertEquals(10.0, RirPolicy.toRpe("0"))
        assertEquals(9.0, RirPolicy.toRpe("1"))
        assertEquals(8.0, RirPolicy.toRpe("2"))
        assertEquals(7.0, RirPolicy.toRpe("3"))
        assertEquals(6.0, RirPolicy.toRpe("4"))
    }

    @Test
    fun `five plus has no precise RPE and warmups never retain an RIR`() {
        assertNull(RirPolicy.toRpe("5+"))
        assertNull(RirPolicy.normalize("5+", warmup = true))
        assertNull(RirPolicy.normalize("2", warmup = true))
    }

    @Test
    fun `effort nobody could see is left as the set holds it, and a warm-up has none`() {
        val set = WorkoutSet(rpe = 7.5)
        assertEquals(null to 7.5, RirPolicy.effort(set, "3", warmup = false, tracked = false))
        assertEquals("3" to 7.0, RirPolicy.effort(set, "3", warmup = false, tracked = true))
        assertEquals(null to null, RirPolicy.effort(set, "3", warmup = true, tracked = false))
    }

    @Test(expected = IllegalArgumentException::class)
    fun `unknown RIR choices are rejected`() {
        RirPolicy.normalize("6", warmup = false)
    }
}
