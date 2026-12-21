package com.workoutapp.wear.data

import java.time.Instant

/**
 * Last-writer-wins timestamp comparison and resolution for cross-device exercise focus sync.
 * Timestamps are millisecond-aligned server instants so phone, watch, and API agree cleanly.
 */
object FocusPolicy {
    const val FOCUS_EPOCH = "1970-01-01T00:00:00Z"

    fun parseMillis(value: String?): Long =
        if (value.isNullOrBlank()) 0L
        else runCatching { Instant.parse(value).toEpochMilli() }.getOrDefault(0L)

    fun isNewerFocus(candidateAt: String?, currentAt: String?): Boolean {
        val next = parseMillis(candidateAt)
        return next > 0L && next > parseMillis(currentAt)
    }

    fun nowStamp(now: Instant = ServerClock.now()): String =
        Instant.ofEpochMilli(now.toEpochMilli()).toString()

    /**
     * The snapshot after the server answers a focus this watch sent, or null when it stays as it is.
     * The server keeps the newest focus but moves a stamp ahead of its own clock back to now, so its
     * stamp can be older than the one sent: while the watch still shows the focus it sent, the server's
     * answer replaces it, or the watch would go on seeing its own focus as newer and send it again on
     * every live check. A focus changed since sending gives way only to a newer one.
     */
    fun settleSent(local: WorkoutSnapshot?, sessionId: String, sentId: String, sentAt: String, response: WorkoutFocusResponse): WorkoutSnapshot? {
        val id = response.activeExerciseId ?: return null
        val at = response.activeExerciseUpdatedAt ?: return null
        if (local == null || local.session.id != sessionId || local.session.exercises.none { it.id == id }) return null
        val stillSent = local.activeExerciseId == sentId && parseMillis(local.activeExerciseUpdatedAt) == parseMillis(sentAt)
        if (!stillSent && !isNewerFocus(at, local.activeExerciseUpdatedAt)) return null
        if (local.activeExerciseId == id && local.activeExerciseUpdatedAt == at) return null
        return local.copy(
            activeExerciseId = id,
            activeExerciseUpdatedAt = at,
            session = local.session.copy(activeExerciseId = id, activeExerciseUpdatedAt = at)
        )
    }

    data class AdoptedFocus(
        val exerciseId: String?,
        val updatedAt: String?,
        val pushLocalToServer: Boolean = false
    )

    fun resolveAdoptedFocus(
        local: WorkoutSnapshot,
        projected: WorkoutSession,
        remote: WorkoutSession,
        fallback: () -> String?
    ): AdoptedFocus {
        val remoteId = remote.activeExerciseId?.takeIf { id -> projected.exercises.any { it.id == id } }
        val localId = local.activeExerciseId?.takeIf { id -> projected.exercises.any { it.id == id } }
        return when {
            remoteId != null && isNewerFocus(remote.activeExerciseUpdatedAt, local.activeExerciseUpdatedAt) ->
                AdoptedFocus(remoteId, remote.activeExerciseUpdatedAt)
            localId != null && isNewerFocus(local.activeExerciseUpdatedAt, remote.activeExerciseUpdatedAt) ->
                AdoptedFocus(localId, local.activeExerciseUpdatedAt, pushLocalToServer = true)
            else -> {
                val chosen = RestPolicy.followedExerciseId(local.session, projected) ?: localId ?: fallback()
                AdoptedFocus(chosen, local.activeExerciseUpdatedAt ?: remote.activeExerciseUpdatedAt)
            }
        }
    }
}
