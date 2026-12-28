package com.workoutapp.wear.data

import com.google.gson.JsonObject

/**
 * Replays queued watch edits over a server session so the screen shows what the lifter did even
 * before WorkoutApp confirms it. Every path that adopts a server copy goes through here; skipping it
 * would make a logged-but-unsynced set briefly read as not done.
 *
 * While an edit waits, the rest stays the one [local] holds, as the countdown beside it does
 * ([RestSync.forAdoption]): Undo reads from it whose rest is running, and the next change which rest it replaces.
 */
object SessionProjection {
    private val gson = WearGson

    fun project(remote: WorkoutSession, operations: List<PendingOperation>, local: WorkoutSession? = null): WorkoutSession {
        if (!remote.active) return remote
        val waiting = operations.filter { it.sessionId == remote.id }.sortedBy { it.sequence }
        var session = if (waiting.isNotEmpty() && local?.id == remote.id) remote.copy(rest = local.rest) else remote
        for (operation in waiting) {
            val request = runCatching { gson.fromJson(operation.requestJson, JsonObject::class.java) }.getOrNull() ?: continue
            session = when (operation.type) {
                "set" -> applySet(session, operation.setId, request)
                "pause" -> session.copy(pausedAt = request.get("occurredAt")?.asString)
                "resume" -> applyResume(session, request)
                "finish" -> session.copy(active = false, finishedAt = request.get("finishedAt")?.asString)
                else -> session
            }
        }
        return session
    }

    private fun applyResume(session: WorkoutSession, request: JsonObject): WorkoutSession = session.copy(
        pausedAt = null,
        pausedSeconds = session.pausedSeconds + pausedSecondsBetween(session.pausedAt, request.get("occurredAt")?.asString)
    )

    private fun applySet(session: WorkoutSession, setId: String?, request: JsonObject): WorkoutSession {
        val exercise = session.exercises.firstOrNull { row -> row.sets.any { it.id == setId } } ?: return session
        val exercises = session.exercises.map { row ->
            if (row.id != exercise.id) row else row.copy(sets = row.sets.map { set ->
                if (set.id != setId) set else set.copy(
                    weightKg = nullableDouble(request, "weightKg", set.weightKg),
                    reps = nullableInt(request, "reps", set.reps),
                    durationSeconds = nullableInt(request, "durationSeconds", set.durationSeconds),
                    rpe = nullableDouble(request, "rpe", set.rpe),
                    rir = nullableString(request, "rir", set.rir),
                    done = request.get("done")?.asBoolean ?: set.done
                )
            })
        }
        return session.copy(exercises = exercises)
    }

    // An explicit null clears the value; only an absent field keeps the server's copy.
    private fun nullableDouble(json: JsonObject, key: String, fallback: Double?): Double? = when {
        !json.has(key) -> fallback
        json.get(key).isJsonNull -> null
        else -> json.get(key).asDouble
    }

    private fun nullableInt(json: JsonObject, key: String, fallback: Int?): Int? = when {
        !json.has(key) -> fallback
        json.get(key).isJsonNull -> null
        else -> json.get(key).asInt
    }

    private fun nullableString(json: JsonObject, key: String, fallback: String?): String? = when {
        !json.has(key) -> fallback
        json.get(key).isJsonNull -> null
        else -> json.get(key).asString
    }
}
