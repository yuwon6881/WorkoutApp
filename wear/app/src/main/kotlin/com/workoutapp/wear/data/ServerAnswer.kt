package com.workoutapp.wear.data

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.IOException

/**
 * Something answered in WorkoutApp's place: the host's page for a service that is down, a proxy's error,
 * or a network's sign-in page. An IOException, so it is waited out like any lost connection: such an
 * answer knows nothing about the workout, the pairing or the edits still queued here.
 */
class UnreachableException(status: Int) : IOException("Not WorkoutApp's own answer ($status)")

internal object ServerAnswer {
    /** Returns WorkoutApp's refusal, or throws when these words are not its own. */
    fun refusal(status: Int, body: String): ApiFailure {
        val json = body.asJsonObject()
        val message = json?.get("message")?.takeIf { it.isJsonPrimitive }?.asString?.takeIf { it.isNotBlank() }
        val ours = when {
            message != null -> true
            // WorkoutApp always says why it cannot answer right now, ends a pairing or lets go of a workout.
            // An empty one of those is the host's, or a route this server does not have.
            body.isBlank() -> status !in EXPLAINED && status !in HOST_FAILURES
            // A 404 lets go of a workout or a pairing, so another service's JSON is not enough for it.
            else -> json != null && status != 404
        }
        if (!ours) throw UnreachableException(status)
        return ApiFailure(status, message ?: "WorkoutApp could not complete that request.")
    }

    /** Every answer WorkoutApp gives is JSON or empty. Only the start is looked at: a workout is long to read twice. */
    fun requireOurs(status: Int, body: String) {
        val first = body.firstOrNull { !it.isWhitespace() } ?: return
        if (first != '{' && first != '[') throw UnreachableException(status)
    }

    private fun String.asJsonObject(): JsonObject? =
        runCatching { JsonParser.parseString(this) }.getOrNull()?.takeIf { it.isJsonObject }?.asJsonObject

    private val EXPLAINED = setOf(401, 403, 404, 429)
    private val HOST_FAILURES = 502..504
}
