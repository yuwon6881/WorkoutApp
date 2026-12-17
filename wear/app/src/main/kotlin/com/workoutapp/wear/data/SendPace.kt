package com.workoutapp.wear.data

import android.os.SystemClock

/**
 * How soon the screen and the workout service try a refused queue again. WorkManager keeps its own
 * backoff, but both of these send the queue before they read, so a WorkoutApp that answered with errors
 * was sent the same edit every couple of seconds. A lost connection is not counted: reading again is how
 * its return is noticed. A new edit or a tap on "Sync now" never waits for this.
 */
internal class SendPace(private val clock: () -> Long = SystemClock::elapsedRealtime) {
    private var refusals = 0
    @Volatile var nextAtMs = 0L
        private set

    val isDue: Boolean get() = clock() >= nextAtMs

    @Synchronized
    fun record(outcome: SyncOutcome) {
        if (!outcome.retryable || outcome.message == WorkoutSyncCoordinator.OFFLINE_MESSAGE) {
            refusals = 0
            nextAtMs = 0L
            return
        }
        nextAtMs = clock() + (FIRST_MS shl refusals.coerceAtMost(MAX_DOUBLINGS)).coerceAtMost(LONGEST_MS)
        refusals++
    }

    private companion object {
        const val FIRST_MS = 2_000L
        const val MAX_DOUBLINGS = 3
        /** One held question long, so an edit is never left for more than that once WorkoutApp recovers. */
        const val LONGEST_MS = 15_000L
    }
}
