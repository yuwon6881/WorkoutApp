package com.workoutapp.wear.ui

import com.workoutapp.wear.data.RirPolicy
import com.workoutapp.wear.data.ServerClock
import com.workoutapp.wear.data.SetPrescription
import com.workoutapp.wear.data.WorkoutRepository
import com.workoutapp.wear.data.WorkoutSession
import java.time.Instant
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

fun formatPairingCode(code: String): String = if (code.length == 8) "${code.take(4)}-${code.drop(4)}" else code

fun formatLoad(value: Double): String = String.format(Locale.US, "%.2f", value).trimEnd('0').trimEnd('.')

fun kgToDisplay(kg: Double, unit: String): Double = if (unit == "lb") kg * WorkoutRepository.LB_PER_KG else kg

/** m:ss below an hour, h:mm:ss above it. */
fun formatClock(totalSeconds: Long): String {
    val seconds = totalSeconds.coerceAtLeast(0)
    val hours = seconds / 3_600
    val minutes = (seconds % 3_600) / 60
    val rest = (seconds % 60).toString().padStart(2, '0')
    return if (hours > 0) "$hours:${minutes.toString().padStart(2, '0')}:$rest" else "$minutes:$rest"
}

/** Rounds up so the display never reads 0:00 while the deadline is still ahead. */
fun remainingSeconds(deadlineEpochMs: Long, nowEpochMs: Long): Long =
    ((deadlineEpochMs - nowEpochMs).coerceAtLeast(0) + 999) / 1_000

/** Milliseconds until a count measured from (or down to) [anchorMs] next changes its second. */
fun nextTickDelay(nowEpochMs: Long, anchorMs: Long): Long = 1_000 - Math.floorMod(nowEpochMs - anchorMs, 1_000L)

fun restProgress(remainingMs: Long, baselineMs: Long): Float =
    if (baselineMs <= 0) 0f else (remainingMs.toFloat() / baselineMs).coerceIn(0f, 1f)

/** Active training time: paused spans are excluded, and a paused clock stays frozen at the pause. */
fun elapsedWorkoutSeconds(session: WorkoutSession, nowEpochMs: Long): Long? {
    val started = parseEpochMs(session.startedAt) ?: return null
    val end = session.pausedAt?.let(::parseEpochMs) ?: session.finishedAt?.let(::parseEpochMs) ?: ServerClock.toServer(nowEpochMs)
    return ((end - started) / 1_000 - session.pausedSeconds).coerceAtLeast(0)
}

fun pairingSecondsLeft(expiresAt: String?, nowEpochMs: Long): Long? =
    expiresAt?.let(::parseEpochMs)?.let { ((it - nowEpochMs) / 1_000).coerceAtLeast(0) }

fun targetRepsText(prescription: SetPrescription?): String? = prescription?.let {
    it.repsText?.takeIf { text -> text.isNotBlank() } ?: when {
        it.repMin <= 0 -> null
        it.repMin == it.repMax || it.repMax <= 0 -> it.repMin.toString()
        else -> "${it.repMin}–${it.repMax}"
    }
}

fun targetRirText(prescription: SetPrescription?): String? = prescription?.let {
    it.rir?.trim()?.takeIf(String::isNotEmpty) ?: it.targetRpe?.let { rpe -> (10 - rpe).roundToInt().toString() }
}

fun stepReps(current: Int, increase: Boolean): Int = (current + if (increase) 1 else -1).coerceIn(MIN_REPS, MAX_REPS)

/**
 * The weight one press of − or + (or one turn of the crown) lands on. It is always a weight the
 * equipment has: the next whole step, not the current number plus a step, so 132.28 lb goes to 135
 * rather than 137.28. The web app has the same rule in `web/src/lib/loadStepper.ts`; both are held
 * to `src/test/resources/load-steps.json`, so change them together.
 *
 * Unknown load must stay unknown until the lifter sets one, so stepping up from unknown starts at a
 * real zero and stepping down past zero returns to "not recorded" rather than inventing a value.
 */
fun stepLoad(
    current: Double?,
    step: Double,
    increase: Boolean,
    available: List<Double> = emptyList(),
    max: Double = Double.POSITIVE_INFINITY
): Double? {
    if (available.isNotEmpty()) {
        if (current == null) return if (increase) available.min() else null
        // Display-unit tolerance (0.005) prevents kg↔lb rounding drift from repeating the same visible load.
        return if (increase) available.filter { it > current + AVAILABLE_STEP_TOLERANCE }.minOrNull() ?: current
        else available.filter { it < current - AVAILABLE_STEP_TOLERANCE }.maxOrNull() ?: current
    }
    if (step <= 0.0) return current
    if (current == null) return if (increase) 0.0 else null
    val tolerance = minOf(FIXED_STEP_TOLERANCE, step / 4)
    if (increase) {
        val above = roundLoadStep((floor((current + tolerance) / step) + 1) * step)
        return if (above > max) current else above
    }
    if (current <= 0.0) return null
    return roundLoadStep((ceil((current - tolerance) / step) - 1).coerceAtLeast(0.0) * step)
}

private fun roundLoadStep(value: Double): Double = kotlin.math.round(value * 1_000_000.0) / 1_000_000.0

private const val AVAILABLE_STEP_TOLERANCE = 0.005

/** A weight converted between units is shown to two decimals, so it can sit just off its own step. */
private const val FIXED_STEP_TOLERANCE = 0.02

/**
 * Steps through [RirPolicy.choices]. On an unrated set with no exact prescribed choice, pressing +
 * starts at "1" (so two taps land on "2") and pressing − starts at "0"; an exact prescribed target
 * is still confirmed on the first press.
 */
fun stepRir(current: String?, increase: Boolean, target: String?): String {
    val choices = RirPolicy.choices
    if (current == null || current !in choices) {
        return target?.takeIf { it in choices } ?: if (increase) "1" else "0"
    }
    val index = (choices.indexOf(current) + if (increase) 1 else -1).coerceIn(0, choices.lastIndex)
    return choices[index]
}

fun plural(count: Int, singular: String, pluralForm: String = "${singular}s"): String =
    "$count ${if (count == 1) singular else pluralForm}"

private fun parseEpochMs(value: String): Long? = runCatching { Instant.parse(value).toEpochMilli() }.getOrNull()

const val MIN_REPS = 1
const val MAX_REPS = 1000

/**
 * A pairing code shown while the watch is offline has run out once its expiry has passed, with a
 * margin for a watch clock a little ahead of the server's. Online, the server's answer decides.
 */
fun offlineCodeExpired(failure: Throwable, expiresAt: String?, nowEpochMs: Long): Boolean {
    if (failure !is java.io.IOException) return false
    val expiry = expiresAt?.let(::parseEpochMs) ?: return false
    return nowEpochMs > expiry + PAIRING_CLOCK_MARGIN_MS
}

private const val PAIRING_CLOCK_MARGIN_MS = 30_000L
