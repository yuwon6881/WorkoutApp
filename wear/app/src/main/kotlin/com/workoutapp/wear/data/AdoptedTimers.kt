package com.workoutapp.wear.data

/**
 * Keeps watch-local timed-set stopwatches aligned with phone changes: drops timers for sets
 * already logged or removed on the phone, and freezes/resumes running timers when the phone
 * pauses or resumes the workout.
 */
internal fun reconcileAdoptedTimers(
    local: WorkoutSnapshot,
    projected: WorkoutSession,
    nowMs: Long
): Map<String, SetTimerSnapshot> {
    val timers = local.setTimers.orEmpty()
    if (timers.isEmpty()) return emptyMap()
    val openSetIds = projected.exercises.asSequence()
        .flatMap { it.sets.asSequence() }
        .filter { !it.done }
        .map { it.id }
        .toSet()
    val becamePaused = local.session.pausedAt == null && projected.pausedAt != null
    val becameResumed = local.session.pausedAt != null && projected.pausedAt == null
    val pauseAtMs = if (becamePaused) {
        ServerClock.watchMs(projected.pausedAt) ?: nowMs
    } else nowMs
    return timers.filterKeys { it in openSetIds }.mapValues { (_, timer) ->
        when {
            becamePaused -> timer.pause(pauseAtMs)
            becameResumed -> timer.resume(nowMs)
            else -> timer
        }
    }
}
