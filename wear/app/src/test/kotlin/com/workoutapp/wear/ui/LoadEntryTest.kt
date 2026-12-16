package com.workoutapp.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LoadEntryTest {
    @Test
    fun `the first digit replaces the current load`() {
        val typed = LoadEntry.of(82.5).digit(1).digit(0).digit(0)
        assertEquals("100", typed.text)
        assertEquals(100.0, typed.value!!, 0.0)
    }

    @Test
    fun `backspace edits the current load`() {
        assertEquals("82.", LoadEntry.of(82.5).backspace().text)
        assertEquals(82.0, LoadEntry.of(82.5).backspace().value!!, 0.0)
        assertEquals("82.75", LoadEntry.of(82.5).backspace().digit(7).digit(5).text)
    }

    @Test
    fun `a decimal point starts from zero and is taken once`() {
        assertEquals("0.5", LoadEntry.of(82.5).point().digit(5).text)
        assertEquals("7.5", LoadEntry.of(null).digit(7).point().point().digit(5).text)
    }

    @Test
    fun `leading zeros, long numbers and a third decimal are ignored`() {
        assertEquals("5", LoadEntry.of(null).digit(0).digit(5).text)
        assertEquals("1234", LoadEntry.of(null).digit(1).digit(2).digit(3).digit(4).digit(5).text)
        assertEquals("1.25", LoadEntry.of(null).digit(1).point().digit(2).digit(5).digit(9).text)
    }

    @Test
    fun `clearing leaves the load unrecorded and too much weight is refused`() {
        val cleared = LoadEntry.of(5.0).backspace()
        assertNull(cleared.value)
        assertTrue(cleared.accepted("kg"))
        assertTrue(LoadEntry("1000", false).accepted("kg"))
        assertFalse(LoadEntry("1001", false).accepted("kg"))
        assertTrue(LoadEntry("2204", false).accepted("lb"))
        assertFalse(LoadEntry("2205", false).accepted("lb"))
    }
}
