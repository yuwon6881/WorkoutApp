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
