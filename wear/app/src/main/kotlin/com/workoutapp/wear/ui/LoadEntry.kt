package com.workoutapp.wear.ui

import com.workoutapp.wear.data.WorkoutRepository

/**
 * What the weight keypad holds. It opens on the current load: the first digit replaces it, while
 * backspace edits it, so both "type a new weight" and "fix the last digit" take the fewest taps.
 */
data class LoadEntry(val text: String, val untouched: Boolean = true) {
    val value: Double? get() = text.trimEnd('.').toDoubleOrNull()

    fun digit(digit: Int): LoadEntry {
        val typed = if (untouched || text == "0") "" else text
        val whole = typed.substringBefore('.')
        val full = if ('.' in typed) typed.substringAfter('.').length >= MAX_DECIMALS else whole.length >= MAX_WHOLE_DIGITS
        return if (full) this else LoadEntry(typed + digit, untouched = false)
    }

    fun point(): LoadEntry {
        val typed = if (untouched) "" else text
        return if ('.' in typed) this else LoadEntry(typed.ifEmpty { "0" } + ".", untouched = false)
    }

    fun backspace(): LoadEntry = LoadEntry(text.dropLast(1), untouched = false)

    /** Empty means "no load recorded", which the step buttons allow too. */
    fun accepted(unit: String): Boolean = value.let { it == null || it <= maxLoad(unit) + 1e-9 }

    companion object {
        private const val MAX_DECIMALS = 2
        private const val MAX_WHOLE_DIGITS = 4
        /** Mirrors the API's heaviest accepted load. */
        private const val MAX_LOAD_KG = 1_000.0

        fun of(load: Double?): LoadEntry = LoadEntry(load?.let(::formatLoad).orEmpty())

        fun maxLoad(unit: String): Double = if (unit == "lb") MAX_LOAD_KG * WorkoutRepository.LB_PER_KG else MAX_LOAD_KG
    }
}
