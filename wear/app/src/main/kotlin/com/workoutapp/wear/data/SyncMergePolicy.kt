package com.workoutapp.wear.data

import com.google.gson.GsonBuilder
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import java.time.Instant

object SyncMergePolicy {
    private val gson = GsonBuilder().serializeNulls().create()

    fun rebaseSet(operation: PendingOperation, remote: WorkoutSession): JsonObject? {
        val request = runCatching { gson.fromJson(operation.requestJson, JsonObject::class.java) }.getOrNull() ?: return null
        val baselineSession = runCatching { gson.fromJson(operation.baselineJson, WorkoutSession::class.java) }.getOrNull() ?: return null
        val baselineSet = findSet(baselineSession, operation.setId) ?: return null
        val remoteSet = findSet(remote, operation.setId) ?: return null
        // Until a set is logged its values are only a suggestion, which the phone re-aims after every
        // set; logging it here settles them.
        val logsOpenSet = !baselineSet.done && !remoteSet.done && request.get("done")?.asBoolean == true
        val fields = if (logsOpenSet) listOf("warmup", "resistanceMode")
            else listOf("weightKg", "reps", "durationSeconds", "rpe", "rir", "done", "warmup", "resistanceMode")
        for (field in fields) {
            val baseValue = gson.toJsonTree(readField(baselineSet, field)) ?: JsonNull.INSTANCE
            val remoteValue = gson.toJsonTree(readField(remoteSet, field)) ?: JsonNull.INSTANCE
            if (remoteValue != baseValue) return null
        }
        return request
    }

    /**
     * True when a refused edit has nothing left to say: the same set was logged with the same values,
     * the workout is already paused or running, or the rest it adjusted was replaced by a newer one.
     */
    fun alreadySettled(operation: PendingOperation, remote: WorkoutSession): Boolean = when (operation.type) {
        "set" -> sameLoggedValues(readRequest(operation), findSet(remote, operation.setId))
        "pause" -> remote.pausedAt != null
        "resume" -> remote.pausedAt == null
        "rest" -> readBaseline(operation)?.let { it.rest?.generation != remote.rest?.generation } ?: false
        else -> false
    }

    private fun sameLoggedValues(request: JsonObject?, set: WorkoutSet?): Boolean {
        if (request == null || set == null) return false
        fun number(field: String): Double? = request.get(field)?.takeUnless { it.isJsonNull }?.asDouble
        fun same(left: Double?, right: Double?) = if (left == null || right == null) left == right else kotlin.math.abs(left - right) < 1e-6
        return request.get("done")?.asBoolean == set.done &&
            same(number("weightKg"), set.weightKg) && same(number("reps"), set.reps?.toDouble()) &&
            same(number("durationSeconds"), set.durationSeconds?.toDouble()) && same(number("rpe"), set.rpe?.toDouble())
    }

    fun rebaseTiming(operation: PendingOperation, remote: WorkoutSession): JsonObject? {
        if (!remote.active) return null
        val baseline = readBaseline(operation) ?: return null
        if (!sameInstant(remote.pausedAt, baseline.pausedAt)) return null
        return readRequest(operation)
    }

    /**
     * A finish rebases only over a workout whose saved content is what the watch finished. The rest
     * is left out: a set queued before the finish starts one on the server, and finishing ends it.
     */
    fun rebaseFinish(operation: PendingOperation, remote: WorkoutSession): JsonObject? {
        if (!remote.active) return null
        val baseline = readBaseline(operation) ?: return null
        if (remote.copy(revision = baseline.revision, rest = baseline.rest) != baseline) return null
        return readRequest(operation)
    }

    /** A rest change rebases over unrelated edits, never over a rest that changed meanwhile. */
    fun rebaseRest(operation: PendingOperation, remote: WorkoutSession): JsonObject? {
        if (!remote.active) return null
        val baseline = readBaseline(operation) ?: return null
        if (baseline.rest?.generation != remote.rest?.generation) return null
        return readRequest(operation)?.apply { addExpectedGeneration(this, remote.rest?.generation) }
    }

    /** Names the rest a request replaces, so the server can refuse it if that rest has changed. */
    fun addExpectedGeneration(request: JsonObject, generation: String?) {
        if (generation == null) request.add("expectedGeneration", JsonNull.INSTANCE)
        else request.addProperty("expectedGeneration", generation)
    }

    private fun readBaseline(operation: PendingOperation): WorkoutSession? =
        runCatching { gson.fromJson(operation.baselineJson, WorkoutSession::class.java) }.getOrNull()

    private fun readRequest(operation: PendingOperation): JsonObject? =
        runCatching { gson.fromJson(operation.requestJson, JsonObject::class.java) }.getOrNull()

    private fun sameInstant(left: String?, right: String?): Boolean {
        if (left == null || right == null) return left == right
        return runCatching { Instant.parse(left) == Instant.parse(right) }.getOrDefault(left == right)
    }

    private fun findSet(session: WorkoutSession, setId: String?): WorkoutSet?
        = session.exercises.asSequence().flatMap { it.sets.asSequence() }.firstOrNull { it.id == setId }

    private fun readField(set: WorkoutSet, field: String): Any? = when (field) {
        "weightKg" -> set.weightKg
        "reps" -> set.reps
        "durationSeconds" -> set.durationSeconds
        "rpe" -> set.rpe
        "rir" -> set.rir
        "done" -> set.done
        "warmup" -> set.warmup
        "resistanceMode" -> set.resistanceMode
        else -> null
    }
}
