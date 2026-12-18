package com.workoutapp.wear.service

import com.workoutapp.wear.data.WorkoutSnapshot

/** When [WorkoutOngoingService] next asks WorkoutApp about a workout whose screen is off. */
internal object PhoneCheckTiming {
    /** As long as WorkoutApp holds a question; it answers a change at once, so asking sooner only costs battery. */
    const val HELD_POLL_MS = 15_000L
    private const val POLL_MS = 10_000L
    private const val PAUSED_POLL_MS = 30_000L
    private const val QUIET_POLL_MS = 60_000L
    private const val QUIET_AFTER_MS = 10 * 60_000L
    private const val FAILED_POLL_MS = 30_000L
    /** One dropped request is normal on a watch; only a run of them means there is no connection. */
    private const val FAILURES_BEFORE_SLOWING = 2
    private const val PRE_ALERT_CHECK_MS = 2_000L
    private const val MIN_POLL_MS = 1_000L
    private const val FOLLOW_PHONE_MS = 2 * 60_000L
    private const val WAKE_LOCK_GRACE_MS = 10_000L

    fun wakeDurationMs(sinceChangeMs: Long?, untilAlertMs: Long?): Long = maxOf(
        sinceChangeMs?.let { FOLLOW_PHONE_MS - it } ?: 0L,
        untilAlertMs?.plus(WAKE_LOCK_GRACE_MS) ?: 0L
    ).coerceAtLeast(0L)

    /**
     * How long to wait before the next background refresh, with one last check just before a rest
     * ends so a skip made on the phone in that window is seen before the watch buzzes. A workout nobody has
     * touched for [quietMs], or an API that keeps failing, is asked less often to spare the battery.
     * Null once the workout is over: nothing to watch.
     */
    fun refreshDelayMs(snapshot: WorkoutSnapshot, nowEpochMs: Long, quietMs: Long = 0L, failures: Int = 0): Long? {
        if (!snapshot.session.active || snapshot.pendingFinish) return null
        val paused = snapshot.session.pausedAt != null
        val steady = maxOf(
            if (paused) PAUSED_POLL_MS else if (failures == 0) HELD_POLL_MS else POLL_MS,
            if (quietMs >= QUIET_AFTER_MS) QUIET_POLL_MS else 0L,
            if (failures >= FAILURES_BEFORE_SLOWING) FAILED_POLL_MS else 0L
        )
        if (paused) return steady
        val untilCheck = (snapshot.restEndsAtEpochMs ?: return steady) - PRE_ALERT_CHECK_MS - nowEpochMs
        return if (untilCheck in MIN_POLL_MS until steady) untilCheck else steady
    }
}
