package com.workoutapp.wear.data

import java.io.IOException

/**
 * The words a failure shows on the watch. Only text written for a lifter is shown as is: WorkoutApp's
 * own refusal, and the checks this app words itself. A lost connection reads as being offline, and
 * anything else (a parse error, a platform exception) falls back, so no exception text reaches a screen.
 */
object FailureText {
    fun of(failure: Throwable, fallback: String, offline: String = OFFLINE): String = when (failure) {
        is ApiFailure -> failure.message?.takeIf { it.isNotBlank() } ?: fallback
        is IOException -> offline
        is NumberFormatException -> fallback
        is IllegalStateException, is IllegalArgumentException -> failure.message?.takeIf { it.isNotBlank() } ?: fallback
        else -> fallback
    }

    const val OFFLINE = "No connection. Try again when the watch is online."
}
