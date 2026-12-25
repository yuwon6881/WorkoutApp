package com.workoutapp.wear.data

import java.io.IOException

/**
 * The words a failure shows on the watch. Only text written for a lifter is shown as is: WorkoutApp's
 * own refusal, and the checks this app words itself. A lost connection reads as being offline, and
 * anything else (a parse error, a platform exception) falls back, so no exception text reaches a screen.
 */
object FailureText {
    /** True when WorkoutApp could not be reached. That passes by itself, so it is said quietly, never as an error. */
    fun isOutage(failure: Throwable): Boolean = failure is IOException || failure.cause is IOException

    fun of(failure: Throwable, fallback: String): String = when (failure) {
        is ApiFailure -> failure.message?.takeIf { it.isNotBlank() } ?: fallback
        is IOException -> OFFLINE
        is NumberFormatException -> fallback
        is IllegalStateException, is IllegalArgumentException -> failure.message?.takeIf { it.isNotBlank() } ?: fallback
        else -> fallback
    }

    const val OFFLINE = "No connection."
}
