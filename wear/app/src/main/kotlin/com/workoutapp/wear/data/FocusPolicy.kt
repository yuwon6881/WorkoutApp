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
     * An answer naming another exercise is that device's choice, shown as [shownFor] says.
     */
    fun settleSent(local: WorkoutSnapshot?, sessionId: String, sentId: String, sentAt: String, response: WorkoutFocusResponse): WorkoutSnapshot? {
        val id = response.activeExerciseId ?: return null
        val at = response.activeExerciseUpdatedAt ?: return null
        if (local == null || local.session.id != sessionId || local.session.exercises.none { it.id == id }) return null
        val stillSent = local.activeExerciseId == sentId && parseMillis(local.activeExerciseUpdatedAt) == parseMillis(sentAt)
        if (!stillSent && !isNewerFocus(at, local.activeExerciseUpdatedAt)) return null
        val shown = if (id == sentId) id else shownFor(local.session, id)
        if (local.activeExerciseId == shown && local.activeExerciseUpdatedAt == at) return null
        return local.copy(
            activeExerciseId = shown,
            activeExerciseUpdatedAt = at,
            session = local.session.copy(activeExerciseId = id, activeExerciseUpdatedAt = at)
        )
    }

    /**
     * What the watch shows when another device is on [exerciseId]. A phone can stay on an exercise whose sets are
     * all logged: moving on by itself is a setting there, and a set logged from its notification moves nothing.
     * The watch has nothing to do there, so it goes on to the exercise with the next set. The focus keeps its
     * stamp, so nothing is sent back and the phone stays where it is.
     */
    fun shownFor(session: WorkoutSession, exerciseId: String): String = RestPolicy.openExerciseId(session, exerciseId)

    /**
     * The exercise the watch was on, or the next one once its last open set was logged or removed elsewhere.
     * One that was finished already was opened here to look back at, so it stays.
     */
    private fun stillOpen(before: WorkoutSession, after: WorkoutSession, exerciseId: String): String {
        val hadOpenSet = before.exercises.any { row -> row.id == exerciseId && row.sets.any { !it.done } }
        return if (hadOpenSet) RestPolicy.openExerciseId(after, exerciseId) else exerciseId
    }

    /**
     * [snapshot] with [session] in place of its own, on the exercise that leads to. The server's answer to an edit
     * made here can bring a set the phone logged meanwhile, which no later read shows as new.
     */
    fun showing(snapshot: WorkoutSnapshot, session: WorkoutSession): WorkoutSnapshot = snapshot.copy(
        session = session,
        activeExerciseId = RestPolicy.followedExerciseId(snapshot.session, session)
            ?: snapshot.activeExerciseId?.let { stillOpen(snapshot.session, session, it) }
    )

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
                AdoptedFocus(shownFor(projected, remoteId), remote.activeExerciseUpdatedAt)
            localId != null && isNewerFocus(local.activeExerciseUpdatedAt, remote.activeExerciseUpdatedAt) ->
                AdoptedFocus(stillOpen(local.session, projected, localId), local.activeExerciseUpdatedAt, pushLocalToServer = true)
            else -> {
                val chosen = RestPolicy.followedExerciseId(local.session, projected)
                    ?: localId?.let { stillOpen(local.session, projected, it) } ?: fallback()
                AdoptedFocus(chosen, local.activeExerciseUpdatedAt ?: remote.activeExerciseUpdatedAt)
            }
        }
    }
}
