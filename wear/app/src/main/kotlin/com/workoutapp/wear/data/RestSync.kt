package com.workoutapp.wear.data

import java.time.Instant

data class RestSyncState(
    val deadlineMs: Long? = null,
    val generation: String? = null,
    val pausedRemainingMs: Long? = null,
    val durationMs: Long? = null
)

/** Reads the server's shared rest into what the watch counts: a deadline, or a paused remainder. */
object RestSync {
    /** Rest state (deadline, generation, paused remainder, total duration) for a server rest at [nowMs]. */
    fun fromServer(rest: SessionRest?, nowMs: Long): RestSyncState {
        if (rest == null) return RestSyncState()
        val duration = rest.durationMs?.takeIf { it > 0 }
        return when (rest.status) {
            "running" -> {
                val deadline = rest.deadlineUtc?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }
                // An ended rest is shown as over; its alert belonged to its own moment.
                if (deadline != null && deadline > nowMs) RestSyncState(deadline, rest.generation, null, duration) else RestSyncState()
            }
            "paused" -> {
                val remaining = rest.pausedRemainingMs
                if (remaining != null && remaining > 0) RestSyncState(null, rest.generation, remaining, duration) else RestSyncState()
            }
            else -> RestSyncState()
        }
    }

    /**
     * The rest the watch shows after adopting [remote] over its own [local] copy of the same workout.
     * Any unsent watch edit (a set, a rest change, or a pause that froze the rest), or a read older
     * than what the watch already holds, keeps the watch's rest. A rest this watch already buzzed
     * for is over, even when the server's clock has it a moment from its deadline.
     */
    fun forAdoption(
        local: WorkoutSnapshot,
        remote: WorkoutSession,
        pending: List<PendingOperation>,
        nowMs: Long
    ): RestSyncState {
        val keepLocal = pending.any { it.sessionId == local.session.id } || remote.revision < local.session.revision
        if (keepLocal) return RestSyncState(local.restEndsAtEpochMs, local.restGeneration, local.pausedRestRemainingMs, local.restDurationMs)
        val rest = fromServer(remote.rest, nowMs)
        return if (rest.generation != null && rest.generation == local.alertedRestGeneration) RestSyncState() else rest
    }
}
