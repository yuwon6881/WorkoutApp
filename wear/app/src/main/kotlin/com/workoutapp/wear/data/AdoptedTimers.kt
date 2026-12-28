package com.workoutapp.wear.data

/**
 * Keeps watch-local timed-set stopwatches aligned with phone changes: drops timers for sets
 * already logged or removed on the phone and stopped readings of a set whose time the phone changed,
 * and freezes/resumes running timers when the phone pauses or resumes the workout.
 */
internal fun reconcileAdoptedTimers(
    local: WorkoutSnapshot,
    projected: WorkoutSession,
    nowMs: Long
): Map<String, SetTimerSnapshot> {
    val timers = local.setTimers.orEmpty()
    if (timers.isEmpty()) return emptyMap()
    val openSets = projected.exercises.flatMap { it.sets }.filter { !it.done }.associateBy { it.id }
    val before = local.session.exercises.flatMap { it.sets }.associate { it.id to it.durationSeconds }
    val becamePaused = local.session.pausedAt == null && projected.pausedAt != null
    val becameResumed = local.session.pausedAt != null && projected.pausedAt == null
    val pauseAtMs = if (becamePaused) {
        ServerClock.watchMs(projected.pausedAt) ?: nowMs
    } else nowMs
    return timers.filter { (id, timer) ->
        val set = openSets[id]
        set != null && (timer.startedAt != null || set.durationSeconds == before[id])
    }.mapValues { (_, timer) ->
        when {
            becamePaused -> timer.pause(pauseAtMs)
            becameResumed -> timer.resume(nowMs)
            else -> timer
        }
    }
}
