package com.workoutapp.wear.data

import java.time.Duration
import java.time.Instant
import kotlin.math.roundToLong

/**
 * The time to stamp on a pause, resume or finish, from a [now] in server time ([ServerClock]). The server refuses one before the workout started
 * or a resume before its pause, so a watch clock running a little behind the phone's is clamped to
 * the latest of those instead of sending an edit that would only come back for review.
 */
fun workoutEventInstant(now: Instant, session: WorkoutSession): Instant =
    listOfNotNull(now, parseInstant(session.startedAt), parseInstant(session.pausedAt)).max()

/** The pause a resume adds, rounded as the server rounds it: a second apart, a queued finish reads as a changed workout. */
fun pausedSecondsBetween(pausedAt: String?, resumedAt: String?): Long {
    val from = parseInstant(pausedAt) ?: return 0L
    val to = parseInstant(resumedAt) ?: return 0L
    return (Duration.between(from, to).toNanos() / 1_000_000_000.0).roundToLong().coerceAtLeast(0L)
}

private fun parseInstant(value: String?): Instant? =
    value?.takeIf { it.isNotBlank() }?.let { runCatching { Instant.parse(it) }.getOrNull() }
