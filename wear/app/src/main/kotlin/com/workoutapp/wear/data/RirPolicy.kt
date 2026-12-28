package com.workoutapp.wear.data

object RirPolicy {
    val choices = listOf("0", "1", "2", "3", "4", "5+")

    fun normalize(value: String?, warmup: Boolean): String? = when {
        warmup -> null
        value == null -> null
        value in choices -> value
        else -> throw IllegalArgumentException("Choose an RIR from 0 to 4 or 5+.")
    }

    /**
     * The RIR and RPE to save with a set. With reps in reserve hidden nobody saw or chose one here, so the set
     * keeps what it holds, to the half point the watch could not show.
     */
    fun effort(set: WorkoutSet, rir: String?, warmup: Boolean, tracked: Boolean): Pair<String?, Double?> =
        if (!tracked && !warmup) set.rir to set.rpe
        else normalize(rir, warmup).let { it to toRpe(it) }

    fun toRpe(value: String?): Double? = when (value) {
        "0", "1", "2", "3", "4" -> 10.0 - value.toInt()
        null, "5+" -> null
        else -> throw IllegalArgumentException("Choose an RIR from 0 to 4 or 5+.")
    }
}
