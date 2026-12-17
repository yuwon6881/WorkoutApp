package com.workoutapp.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class NumeralFitTest {
    /** Every character half as wide as the numeral is tall. */
    private val width = { text: String, sp: Float -> text.length * sp * 0.5f }

    @Test
    fun `numbers stay full size while each fits its slot`() {
        assertEquals(20f, sharedNumeralSp(listOf(NumeralSlot("102.25", 60f), NumeralSlot("12", 20f)), 20f, 12f, widthDp = width), 0f)
    }

    @Test
    fun `one number that does not fit takes the whole row down with it`() {
        assertEquals(16f, sharedNumeralSp(listOf(NumeralSlot("102.25", 50f), NumeralSlot("12", 20f)), 20f, 12f, widthDp = width), 0f)
    }

    @Test
    fun `the row never shrinks past legible`() {
        assertEquals(12f, sharedNumeralSp(listOf(NumeralSlot("1025.15", 10f)), 20f, 12f, widthDp = width), 0f)
    }

    @Test
    fun `a number drawn smaller is measured smaller`() {
        assertEquals(20f, sharedNumeralSp(listOf(NumeralSlot("Body", 34f, scale = 0.85f)), 20f, 12f, widthDp = width), 0f)
    }
}
