package com.workoutapp.wear.data

import kotlin.math.abs

data class RestSyncState(
    val deadlineMs: Long? = null,
    val generation: String? = null,
    val pausedRemainingMs: Long? = null,
    val durationMs: Long? = null
)

/** Reads the server's shared rest into what the watch counts: a deadline on the watch's own clock, or a paused remainder. */
object RestSync {
    /** Below this, two readings of one deadline are the same rest; above it, the countdowns visibly differ. */
    private const val REALIGN_MS = 150L
    private val COUNTED = setOf("running", "elapsed")

    /** Rest state (deadline, generation, paused remainder, total duration) for a server rest at [nowMs]. */
    fun fromServer(rest: SessionRest?, nowMs: Long): RestSyncState {
        if (rest == null) return RestSyncState()
        val duration = rest.durationMs?.takeIf { it > 0 }
        return when (rest.status) {
            "running" -> {
                val deadline = ServerClock.watchMs(rest.deadlineUtc)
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
     * for is over, even when the server's clock has it a moment from its deadline. The other way round, a
     * rest the server already calls over stays until this watch has buzzed for it: dropping it on the
     * last check before the alert is how a rest used to end in silence.
     */
    fun forAdoption(
        local: WorkoutSnapshot,
        remote: WorkoutSession,
        pending: List<PendingOperation>,
        nowMs: Long
    ): RestSyncState {
        val keepLocal = pending.any { it.sessionId == local.session.id } || remote.revision < local.session.revision
        if (keepLocal) return RestSyncState(local.restEndsAtEpochMs, local.restGeneration, local.pausedRestRemainingMs, local.restDurationMs)
        val generation = remote.rest?.generation
        if (generation != null && generation == local.alertedRestGeneration) return RestSyncState()
        val counting = local.restEndsAtEpochMs
        if (counting != null && generation != null && generation == local.restGeneration && remote.rest.status in COUNTED) {
            val deadline = ServerClock.watchMs(remote.rest.deadlineUtc)?.takeIf { abs(it - counting) >= REALIGN_MS } ?: counting
            return RestSyncState(deadline, generation, null, remote.rest.durationMs?.takeIf { it > 0 } ?: local.restDurationMs)
        }
        return fromServer(remote.rest, nowMs)
    }
}
