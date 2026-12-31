package com.workoutapp.wear.data

import com.google.gson.JsonNull
import com.google.gson.JsonObject
import java.time.Instant

object SyncMergePolicy {
    private val gson = WearGson

    fun rebaseSet(operation: PendingOperation, remote: WorkoutSession): JsonObject? {
        val request = runCatching { gson.fromJson(operation.requestJson, JsonObject::class.java) }.getOrNull() ?: return null
        val baselineSession = runCatching { gson.fromJson(operation.baselineJson, WorkoutSession::class.java) }.getOrNull() ?: return null
        val baselineSet = findSet(baselineSession, operation.setId) ?: return null
        val remoteSet = findSet(remote, operation.setId) ?: return null
        // Until a set is logged its values are only a suggestion, which the phone re-aims after every
        // set; logging or editing an open set here settles them as long as the set stays open and its
        // warm-up / resistance shape is unchanged.
        val openSetEdit = !baselineSet.done && !remoteSet.done && request.has("done")
        val fields = if (openSetEdit) listOf("warmup", "resistanceMode")
            else listOf("weightKg", "reps", "durationSeconds", "rpe", "rir", "done", "warmup", "resistanceMode")
        for (field in fields) {
            val baseValue = gson.toJsonTree(readField(baselineSet, field)) ?: JsonNull.INSTANCE
            val remoteValue = gson.toJsonTree(readField(remoteSet, field)) ?: JsonNull.INSTANCE
            if (field == "weightKg") {
                val baseNum = baseValue.takeIf { it.isJsonPrimitive }?.asDouble
                val remoteNum = remoteValue.takeIf { it.isJsonPrimitive }?.asDouble
                val sameWeight = if (baseNum == null || remoteNum == null) baseNum == remoteNum
                    else kotlin.math.abs(baseNum - remoteNum) < 1e-6
                if (!sameWeight) return null
            } else if (remoteValue != baseValue) return null
        }
        // The last set, or an undo, ends the rest that was running here. One started elsewhere since then is not that rest.
        val rest = embeddedRest(request)
        if (rest != null && action(rest) == "skip" && replacedGeneration(rest, baselineSession) != remote.rest?.generation) request.remove("rest")
        return request
    }

    /**
     * The next queued change to the rest, naming it as [server] does after a pause or resume: the server gives a
     * rest a new name each time, and a change that names the old one is let go as meant for another rest.
     * Null when nothing queued changes that rest, or a set starts one of its own first.
     */
    fun renamedRest(server: WorkoutSession, remaining: List<PendingOperation>): Pair<PendingOperation, JsonObject>? {
        for (operation in remaining.filter { it.sessionId == server.id }.sortedBy { it.sequence }) {
            val request = readRequest(operation) ?: continue
            val change = if (operation.type == "rest") request else embeddedRest(request)
            // The pause or resume after this one names the rest again once it is saved.
            if (operation.type == "pause" || operation.type == "resume" || (change != null && action(change) == "start")) return null
            if (change == null) continue
            addExpectedGeneration(change, server.rest?.generation)
            return operation to request
        }
        return null
    }

    private fun embeddedRest(request: JsonObject): JsonObject? = request.get("rest")?.takeIf { it.isJsonObject }?.asJsonObject

    private fun action(rest: JsonObject): String? = rest.get("action")?.takeUnless { it.isJsonNull }?.asString

    /** True for values typed into a set that was not logged; taking a logged set back is not one. */
    fun isDraft(operation: PendingOperation): Boolean = operation.type == "set" &&
        readRequest(operation)?.get("done")?.asBoolean == false &&
        readBaseline(operation)?.let { findSet(it, operation.setId)?.done == false } == true

    /**
     * True when a refused edit has nothing left to say: the same set was logged with the same values,
     * an unlogged draft edit targets a set the phone already logged, the workout is already paused or
     * running, or the rest it adjusted was replaced by a newer one.
     */
    fun alreadySettled(operation: PendingOperation, remote: WorkoutSession): Boolean = when (operation.type) {
        "set" -> {
            val remoteSet = findSet(remote, operation.setId)
            (remoteSet?.done == true && isDraft(operation)) || sameLoggedValues(readRequest(operation), remoteSet)
        }
        "pause" -> remote.pausedAt != null
        "resume" -> remote.pausedAt == null
        "rest" -> readBaseline(operation)?.let { replacedGeneration(readRequest(operation), it) != remote.rest?.generation } ?: false
        else -> false
    }

    /**
     * True when WorkoutApp has since swapped the exercise this set belongs to. A swap keeps the set's
     * identity, so without this check a bench press would be saved as a set of whatever replaced it.
     */
    fun exerciseSwapped(operation: PendingOperation, remote: WorkoutSession): Boolean {
        if (operation.type != "set") return false
        val logged = readBaseline(operation)?.let { findExercise(it, operation.setId) } ?: return false
        val current = findExercise(remote, operation.setId) ?: return false
        return logged.name != current.name
    }

    private fun sameLoggedValues(request: JsonObject?, set: WorkoutSet?): Boolean {
        if (request == null || set == null) return false
        fun number(field: String): Double? = request.get(field)?.takeUnless { it.isJsonNull }?.asDouble
        fun text(field: String): String? = request.get(field)?.takeUnless { it.isJsonNull }?.asString
        fun same(left: Double?, right: Double?, tol: Double = 1e-6) =
            if (left == null || right == null) left == right else kotlin.math.abs(left - right) < tol
        return request.get("done")?.asBoolean == set.done &&
            same(number("weightKg"), set.weightKg, 0.005) && same(number("reps"), set.reps?.toDouble()) &&
            same(number("durationSeconds"), set.durationSeconds?.toDouble()) && same(number("rpe"), set.rpe?.toDouble()) &&
            text("rir") == set.rir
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
     * So are the values of sets neither side logged: the phone re-aims them after every set, and
     * finishing leaves them out.
     */
    fun rebaseFinish(operation: PendingOperation, remote: WorkoutSession): JsonObject? {
        if (!remote.active) return null
        val baseline = readBaseline(operation) ?: return null
        if (normalizedForFinish(remote, baseline) != normalizedForFinish(baseline, baseline)) return null
        return readRequest(operation)
    }

    /** Strips transient metadata (load grids, focus, rest, revision, bodyweight) and open-set guesses. */
    private fun normalizedForFinish(session: WorkoutSession, baseline: WorkoutSession): WorkoutSession {
        val open = baseline.exercises.flatMap { it.sets }.filter { !it.done }.associateBy { it.id }
        return session.copy(
            revision = baseline.revision,
            rest = baseline.rest,
            // The server writes the same moment with other digits.
            pausedAt = if (sameInstant(session.pausedAt, baseline.pausedAt)) baseline.pausedAt else session.pausedAt,
            bodyWeight = baseline.bodyWeight,
            activeExerciseId = baseline.activeExerciseId,
            activeExerciseUpdatedAt = baseline.activeExerciseUpdatedAt,
            exercises = session.exercises.map { exercise ->
                exercise.copy(
                    loadStepKg = null,
                    availableLoadsKg = null,
                    // Absent from a copy an older build saved; a swap changes the name as well.
                    exerciseId = null,
                    sets = exercise.sets.map { set -> if (set.done) set else open[set.id] ?: set }
                )
            }
        )
    }

    /** A rest change rebases over unrelated edits, never over a rest that changed meanwhile. */
    fun rebaseRest(operation: PendingOperation, remote: WorkoutSession): JsonObject? {
        if (!remote.active) return null
        val baseline = readBaseline(operation) ?: return null
        if (replacedGeneration(readRequest(operation), baseline) != remote.rest?.generation) return null
        return readRequest(operation)?.apply { addExpectedGeneration(this, remote.rest?.generation) }
    }

    /** Names the rest a request replaces, so the server can refuse it if that rest has changed. */
    fun addExpectedGeneration(request: JsonObject, generation: String?) {
        if (generation == null) request.add("expectedGeneration", JsonNull.INSTANCE)
        else request.addProperty("expectedGeneration", generation)
    }

    /**
     * The rest this change was made on. The request names it; the baseline's copy can be older, because
     * a refresh behind a queued set takes the server's workout while the watch keeps its own rest.
     */
    private fun replacedGeneration(change: JsonObject?, baseline: WorkoutSession): String? {
        val expected = change?.get("expectedGeneration") ?: return baseline.rest?.generation
        return if (expected.isJsonNull) null else expected.asString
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

    private fun findExercise(session: WorkoutSession, setId: String?): WorkoutExercise? =
        session.exercises.firstOrNull { exercise -> exercise.sets.any { it.id == setId } }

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
