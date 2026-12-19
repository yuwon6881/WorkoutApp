package com.workoutapp.wear.data

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.workoutapp.wear.ui.formatLoad
import com.workoutapp.wear.ui.kgToDisplay

/**
 * Words for queued edits the watch has to drop, so the lifter can re-enter what was logged: dropping
 * an edit is only acceptable when its values are still readable afterwards.
 */
object LostEditSummary {
    private const val MAX_LISTED = 3
    private val gson = WearGson

    /** "Bench press 60 kg × 8" for a logged set, or null for edits that carry no values worth keeping. */
    fun describe(operation: PendingOperation, unit: String): String? {
        if (operation.type != "set") return null
        val request = runCatching { JsonParser.parseString(operation.requestJson).asJsonObject }.getOrNull() ?: return null
        if (request.get("done")?.takeIf { !it.isJsonNull }?.asBoolean == false) return null
        val exercise = exerciseFor(operation)
        val name = exercise?.name?.takeIf { it.isNotBlank() } ?: "A set"
        val set = exercise?.sets?.firstOrNull { it.id == operation.setId }
        val mode = request.get("resistanceMode")?.takeIf { !it.isJsonNull }?.runCatching { asString }?.getOrNull()
            ?: set?.resistanceMode ?: "external"
        val parts = listOfNotNull(
            number(request, "weightKg")?.let { kg -> formatQualifiedLoad(kg, unit, mode, exercise?.weightBasis) },
            number(request, "reps")?.let { "× ${it.toInt()}" },
            number(request, "durationSeconds")?.let { "${it.toInt()} s" }
        )
        return if (parts.isEmpty()) name else "$name ${parts.joinToString(" ")}"
    }

    /** The first few descriptions, with a count for the rest; empty when nothing carried values. */
    fun list(operations: List<PendingOperation>, unit: String): String {
        val described = operations.mapNotNull { describe(it, unit) }
        if (described.isEmpty()) return ""
        val shown = described.take(MAX_LISTED).joinToString("; ")
        val more = described.size - MAX_LISTED
        return if (more > 0) "$shown; +$more more" else shown
    }

    private fun exerciseFor(operation: PendingOperation): WorkoutExercise? {
        val setId = operation.setId ?: return null
        val baseline = runCatching { gson.fromJson(operation.baselineJson, WorkoutSession::class.java) }.getOrNull() ?: return null
        return baseline.exercises.firstOrNull { exercise -> exercise.sets.any { it.id == setId } }
    }

    private fun number(request: JsonObject, key: String): Double? =
        request.get(key)?.takeIf { !it.isJsonNull }?.runCatching { asDouble }?.getOrNull()

    private fun formatQualifiedLoad(kg: Double, unit: String, mode: String, weightBasis: String?): String {
        val display = formatLoad(kgToDisplay(kg, unit))
        return when {
            mode == "added" && kg > 0.0 -> "+$display $unit"
            mode == "assistance" && kg > 0.0 -> "−$display $unit"
            mode == "external" && weightBasis == "per_side" -> "$display $unit/side"
            else -> "$display $unit"
        }
    }
}
