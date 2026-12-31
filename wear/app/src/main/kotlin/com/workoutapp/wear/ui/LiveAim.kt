package com.workoutapp.wear.ui

import com.workoutapp.wear.data.SetPrescription
import com.workoutapp.wear.data.WorkoutExercise
import com.workoutapp.wear.data.WorkoutSet
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** The load (kg), reps and effort a set starts with. */
data class AimedInputs(val weightKg: Double?, val reps: Int?, val rpe: Double?, val rir: String?)

/**
 * Mirrors the phone's live adjustment (`web/src/lib/liveAdjustment.ts` and `liveAdjustmentAim.ts`) so
 * a workout logged from the wrist steers its later sets the same way: each kind of working set (straight
 * sets together, each technique with its own) learns how far its logged sets landed from their plan,
 * and its session fade, and every later set still holding the server's prefill is re-aimed to the load,
 * reps and reserve closest to its target. A drop set, myo-rep or partials set with none of its kind
 * logged follows the straight set before it (pause and tempo sets keep their own load), and so does a
 * set for as many reps as possible that starts at that set's load.
 * A movement with no history steers from its first logged set, and a row with nothing of its own at this
 * gym from the set logged in the movement's other row that was planned most like it ([OtherRows]).
 *
 * The phone tracks which inputs its own fill wrote; the watch cannot, so here a set is the app's to
 * move only while it still holds the server's prefill (or, with no history, is still blank). A set
 * the phone already re-aimed and saved keeps the phone's values.
 *
 * It is a pure reading of the session: the aimed values become the set page's starting values and
 * are sent only when the lifter logs that set.
 */
object LiveAim {
    fun aimedSets(
        exercise: WorkoutExercise, trackRir: Boolean, referenceKg: Double?, unit: String, others: List<WorkoutExercise> = emptyList()
    ): Map<Int, AimedInputs> {
        if (exercise.trackingMode == "duration") return emptyMap()
        val externalAssisted = exercise.loadModel == "external" && loadIsHelp(exercise.loadModel, null, exercise.name)
        val entry = if (externalAssisted) "none" else resolveLoadEntry(exercise, null, false)
        val reading = Reading(entry, referenceKg, trackRir, externalAssisted)
        val axis = loadAxisFor(entry, referenceKg, loadGrid(exercise, unit))
        val baselines = firstTimeBaselines(exercise, reading)
        val deviations = loggedDeviations(exercise, reading, baselines)
        val trends = deviations.mapValues { (_, list) -> deviationTrend(list) }
        fun fromOtherRow(kind: String, plan: SetPrescription?, target: RepPlan?): SetReading? {
            if (target == null || others.isEmpty() || isPercentLoad(plan) || !OtherRows.hasNoOwnStart(exercise, kind)) return null
            val readable = OtherRows.results(others, kind)
                .filter { (it.set.reps ?: 0) > 0 && (entry != "external" || it.set.weightKg != null) }
            return OtherRows.closest(readable, target)?.let { resultOf(it.set, it.plan, reading) }
        }

        val aimed = mutableMapOf<Int, AimedInputs>()
        val current = exercise.sets.map(::inputsOf).toMutableList()
        val places = mutableMapOf<String, Int>()
        exercise.sets.forEachIndexed { index, set ->
            if (!steerable(exercise, index)) return@forEachIndexed
            val plan = exercise.prescription.getOrNull(index)
            val kind = setKind(set, plan)
            val place = places[kind] ?: 0
            places[kind] = place + 1
            if (set.done) return@forEachIndexed
            val target = repPlan(plan)
            val prefill = baseInputs(set, plan, trackRir)
            if (isRelativePercentLoad(plan) || (prefill == null && isPercentLoad(plan))) return@forEachIndexed
            val other = fromOtherRow(kind, plan, target)
            val first = other?.first ?: baselines[kind]
            val base = if (other != null) atReserve(other.first.weightKg, other.first.reps, plan, trackRir) else baseFor(set, plan, first, trackRir)
            if (target == null && prefill != null) {
                val otherLoad = if (set.reps == null && sameLoad(set.weightKg, prefill.weightKg)) OtherRows.loadFor(exercise, index, others) else null
                (otherLoad ?: openSetLoad(exercise, current, index))?.let { load ->
                    current[index] = current[index].copy(weightKg = load)
                    aimed[index] = current[index]
                }
                return@forEachIndexed
            }
            if (target == null || base?.reps == null) return@forEachIndexed
            val untouched = if (prefill != null) holds(current[index], prefill) else isBlank(set)
            if (!untouched) return@forEachIndexed
            val last = deviations[kind]?.lastOrNull()
            var next: AimedInputs? = if (last != null) {
                val projected = countedOn(base.reps, target, first) + carriedDeviation(last.reps) +
                    (trends[kind] ?: 0.0) * (place - last.position)
                aimedInputs(base, target, projected, axis, trackRir)
            } else if (other != null) {
                aimedInputs(base, target, countedOn(base.reps, target, first) + carriedDeviation(other.surplus), axis, trackRir)
            } else if (kind == STRAIGHT || kind == PAUSE || kind == TEMPO) {
                base
            } else {
                followStraightLoad(exercise, current, index, base, trackRir)
            }
            val nextWeight = next?.weightKg
            if (last == null && axis != null && next != null && nextWeight != null &&
                !exercise.availableLoadsKg.isNullOrEmpty() && axis.candidates(nextWeight, null).none { abs(it - nextWeight) < 1e-4 }
            ) {
                next = aimedInputs(next, target, (next.reps ?: target.low) + target.goal, axis, trackRir)
            }
            if (next == null || sameInputs(next, current[index])) return@forEachIndexed
            current[index] = next
            aimed[index] = next
        }
        return aimed
    }

    /** The reserve a program aims for: the printed reserve (a range or floor by its harder end), else 10 − RPE, else 2. */
    fun targetReserve(plan: SetPrescription?): Double {
        val text = plan?.rir?.trim()
        if (text == "5+") return 5.0
        val range = text?.let { RESERVE_RANGE.matchEntire(it) }
        if (range != null) {
            val low = range.groupValues[1].toDouble()
            val high = range.groupValues[2].takeIf { it.isNotEmpty() }?.toDouble() ?: Double.POSITIVE_INFINITY
            return min(low, high)
        }
        return plan?.targetRpe?.let { max(0.0, 10 - it) } ?: DEFAULT_RESERVE
    }

    private data class Reading(val entry: String, val referenceKg: Double?, val trackRir: Boolean, val externalAssisted: Boolean = false)
    internal data class RepPlan(val low: Int, val high: Int, val goal: Double)
    internal data class Deviation(val position: Int, val reps: Double)
    private class LoadAxis(
        val total: (Double) -> Double,
        val entered: (Double) -> Double,
        val candidates: (Double, Double?) -> List<Double>
    )
    private data class LoadGrid(val stepKg: Double, val availableLoadsKg: List<Double>?)

    private fun loadGrid(exercise: WorkoutExercise, unit: String) = LoadGrid(
        resolvedLoadStepKg(exercise, unit),
        exercise.availableLoadsKg?.takeIf { it.isNotEmpty() }
    )

    private fun inputsOf(set: WorkoutSet) = AimedInputs(set.weightKg, set.reps, set.rpe, set.rir)

    private fun sameLoadAndReps(left: AimedInputs, right: AimedInputs): Boolean =
        (if (left.weightKg == null) right.weightKg == null else right.weightKg != null && abs(left.weightKg - right.weightKg) < 1e-4) &&
            left.reps == right.reps

    private fun sameInputs(left: AimedInputs, right: AimedInputs) =
        sameLoadAndReps(left, right) && left.rpe == right.rpe && left.rir == right.rir

    private fun holds(current: AimedInputs, fill: AimedInputs) =
        sameInputs(current, fill) || (sameLoadAndReps(current, fill) && current.rpe == null && current.rir == null)

    private fun baseInputs(set: WorkoutSet, plan: SetPrescription?, trackRir: Boolean): AimedInputs? {
        val suggestion = set.suggestion ?: return null
        if (!hasStartingTarget(set, plan)) return null
        return atReserve(suggestion.suggestedLoadKg, suggestion.suggestedReps, plan, trackRir)
    }

    /** A load and reps at the reserve this set's own plan asks for. */
    private fun atReserve(weightKg: Double?, reps: Int?, plan: SetPrescription?, trackRir: Boolean): AimedInputs {
        val effort = if (trackRir) effortPatch(jsRound(targetReserve(plan))) else null
        return AimedInputs(weightKg, reps, effort?.first, effort?.second)
    }

    internal fun repPlan(plan: SetPrescription?): RepPlan? {
        if (plan == null || plan.warmup || plan.repMin <= 0 || hasOpenReps(plan)) return null
        val high = if (plan.repMax >= plan.repMin) plan.repMax else plan.repMin
        return RepPlan(plan.repMin, high, targetReserve(plan))
    }

    /** Mirrors `hasOpenReps` in `web/src/lib/setTarget.ts`: a set for as many reps as possible, with no number printed. */
    fun hasOpenReps(plan: SetPrescription?): Boolean {
        val text = plan?.repsText?.trim().orEmpty()
        return text.isNotEmpty() && OPEN_REPS.containsMatchIn(text) && !text.any { it.isDigit() }
    }

    private fun movedLoad(entry: String, referenceKg: Double?, entered: Double?): Double? {
        if (entered == null) return null
        if (entry == "external") return entered.takeIf { it > 0 }
        if (referenceKg == null || referenceKg <= 0) return null
        return when (entry) {
            "added" -> referenceKg + entered
            "assistance" -> (referenceKg - entered).takeIf { it > 0 }
            else -> null
        }
    }

    private fun effortValue(set: WorkoutSet): Double? = when {
        set.rir == "5+" -> 5.0
        set.rpe != null -> jsRound(10 - set.rpe).toDouble()
        else -> set.rir?.trim()?.toIntOrNull()?.takeIf { it in 0..4 }?.toDouble()
    }

    private fun repsToFailureAtPlan(set: WorkoutSet, plannedKg: Double?, goal: Double, reading: Reading): Double? {
        val reps = set.reps?.takeIf { it > 0 } ?: return null
        if (reading.externalAssisted) {
            val sameHelp = if (set.weightKg == null) plannedKg == null else plannedKg != null && abs(set.weightKg - plannedKg) < 1e-4
            if (!sameHelp) return null
        }
        val reserve = if (reading.trackRir) effortValue(set) ?: goal else goal
        val actual = movedLoad(reading.entry, reading.referenceKg, set.weightKg)
        val planned = movedLoad(reading.entry, reading.referenceKg, plannedKg)
        if (actual == null || planned == null) return reps + reserve
        return actual * (reps + reserve + 30) / planned - 30
    }

    private fun clampReps(reps: Int, target: RepPlan): Int = min(target.high, max(target.low, reps))

    private fun steerable(exercise: WorkoutExercise, index: Int): Boolean =
        !exercise.sets[index].warmup && exercise.prescription.getOrNull(index)?.warmup != true

    private fun setKind(set: WorkoutSet, plan: SetPrescription?): String =
        if (set.warmup || plan?.warmup == true) "warmup" else setTechniqueKey(plan) ?: STRAIGHT

    /** What a movement's first logged set showed: its load, the reps there that leave its target reserve, and the reps to failure they come to. */
    private data class FirstResult(val weightKg: Double?, val reps: Int, val toFailure: Double)

    /** A first result read from a logged set, and how many reps it had left over beyond that reading. */
    private data class SetReading(val first: FirstResult, val surplus: Double)

    /** A set for as many reps as possible has no range to hold the reading in. */
    private fun resultOf(set: WorkoutSet, plan: SetPrescription?, reading: Reading): SetReading? {
        val target = repPlan(plan)
        val goal = target?.goal ?: targetReserve(plan)
        val toFailure = repsToFailureAtPlan(set, set.weightKg, goal, reading) ?: return null
        val reps = if (target != null) clampReps(jsRound(toFailure - goal), target) else max(1, jsRound(toFailure - goal))
        return SetReading(FirstResult(set.weightKg, reps, reps + goal), toFailure - reps - goal)
    }

    private fun firstTimeBaselines(exercise: WorkoutExercise, reading: Reading): Map<String, FirstResult> {
        val withHistory = mutableSetOf<String>()
        val firsts = mutableMapOf<String, FirstResult>()
        exercise.sets.forEachIndexed { index, set ->
            if (!steerable(exercise, index)) return@forEachIndexed
            val plan = exercise.prescription.getOrNull(index)
            val kind = setKind(set, plan)
            if (baseInputs(set, plan, reading.trackRir) != null) {
                withHistory += kind
                return@forEachIndexed
            }
            if (kind in firsts || !set.done || repPlan(plan) == null) return@forEachIndexed
            firsts[kind] = resultOf(set, plan, reading)?.first ?: return@forEachIndexed
        }
        withHistory.forEach { firsts.remove(it) }
        return firsts
    }

    private fun baseFor(set: WorkoutSet, plan: SetPrescription?, first: FirstResult?, trackRir: Boolean): AimedInputs? =
        baseInputs(set, plan, trackRir) ?: first?.let { atReserve(it.weightKg, it.reps, plan, trackRir) }

    /**
     * The reps to failure a set's base counts on at its load. The server plans each set from its own history. With
     * none, no set can count on more than the first one showed: a set that leaves more in reserve than that one gets
     * fewer reps, and one that leaves less keeps the reps, since the sets before it have taken what it gives up.
     */
    private fun countedOn(baseReps: Int, target: RepPlan, first: FirstResult?): Double =
        if (first != null) min(first.reps + target.goal, first.toFailure) else clampReps(baseReps, target) + target.goal

    private fun loggedDeviations(exercise: WorkoutExercise, reading: Reading, baselines: Map<String, FirstResult>): Map<String, List<Deviation>> {
        val byKind = mutableMapOf<String, MutableList<Deviation>>()
        val places = mutableMapOf<String, Int>()
        exercise.sets.forEachIndexed { index, set ->
            if (!steerable(exercise, index)) return@forEachIndexed
            val plan = exercise.prescription.getOrNull(index)
            val kind = setKind(set, plan)
            val position = places[kind] ?: 0
            places[kind] = position + 1
            val target = repPlan(plan) ?: return@forEachIndexed
            val first = baselines[kind]
            val base = baseFor(set, plan, first, reading.trackRir)
            val baseReps = base?.reps ?: return@forEachIndexed
            if (!set.done) return@forEachIndexed
            val actual = repsToFailureAtPlan(set, base.weightKg, target.goal, reading) ?: return@forEachIndexed
            byKind.getOrPut(kind) { mutableListOf() } += Deviation(position, actual - countedOn(baseReps, target, first))
        }
        return byKind
    }

    private fun isBlank(set: WorkoutSet): Boolean {
        val suggestion = set.suggestion
        val shownTarget = if (suggestion != null && suggestion.sourceSessionId == null && suggestion.sourceDate == null) suggestion.suggestedReps else null
        if ((set.reps != null && set.reps != shownTarget) || set.rpe != null || set.rir != null) return false
        // The server writes a suggested load into the set itself, so on the phone a set showing one is not blank.
        return set.weightKg == null && set.suggestion?.suggestedLoadKg == null
    }

    private fun followStraightLoad(exercise: WorkoutExercise, sets: List<AimedInputs>, index: Int, base: AimedInputs, trackRir: Boolean): AimedInputs {
        if (isPercentLoad(exercise.prescription.getOrNull(index))) return base
        for (before in index - 1 downTo 0) {
            val plan = exercise.prescription.getOrNull(before)
            if (!steerable(exercise, before) || setKind(exercise.sets[before], plan) != STRAIGHT) continue
            val straightBase = baseInputs(exercise.sets[before], plan, trackRir)
            val followed = straightBase?.weightKg != null && base.weightKg != null && abs(straightBase.weightKg - base.weightKg) < 1e-4
            if (!followed) return base
            val load = sets[before].weightKg ?: return base
            return base.copy(weightKg = load)
        }
        return base
    }

    /**
     * Mirrors `openSetLoad` in `web/src/lib/liveOpenSets.ts`: the load an unlogged set with no rep target
     * moves to with the straight sets it started level with, or null to leave it alone.
     */
    private fun openSetLoad(exercise: WorkoutExercise, sets: List<AimedInputs>, index: Int): Double? {
        val plan = exercise.prescription.getOrNull(index)
        val start = exercise.sets[index].suggestion?.suggestedLoadKg
        if (sets[index].reps != null || setKind(exercise.sets[index], plan) != STRAIGHT || isPercentLoad(plan) ||
            !sameLoad(sets[index].weightKg, start)
        ) return null
        for (before in index - 1 downTo 0) {
            val earlier = exercise.prescription.getOrNull(before)
            if (setKind(exercise.sets[before], earlier) != STRAIGHT || repPlan(earlier) == null) continue
            if (isPercentLoad(earlier) || isRelativePercentLoad(earlier) ||
                !sameLoad(exercise.sets[before].suggestion?.suggestedLoadKg, start)
            ) return null
            return sets[before].weightKg?.takeUnless { sameLoad(it, sets[index].weightKg) }
        }
        return null
    }

    private fun sameLoad(left: Double?, right: Double?): Boolean = left != null && right != null && abs(left - right) < 1e-4

    internal fun carriedDeviation(reps: Double): Double =
        if (reps > 0) max(reps * SMALL_SURPLUS_CARRY, reps - FATIGUE_ALLOWANCE_REPS) else reps

    internal fun deviationTrend(deviations: List<Deviation>): Double {
        if (deviations.size < 2) return 0.0
        val meanPosition = deviations.sumOf { it.position.toDouble() } / deviations.size
        val meanReps = deviations.sumOf { it.reps } / deviations.size
        val spread = deviations.sumOf { (it.position - meanPosition) * (it.position - meanPosition) }
        if (spread <= EPSILON) return 0.0
        val slope = deviations.sumOf { (it.position - meanPosition) * (it.reps - meanReps) } / spread
        return max(-MAX_DROP_PER_SET, min(0.0, slope))
    }

    private fun loadAxisFor(entry: String, referenceKg: Double?, grid: LoadGrid): LoadAxis? {
        if (grid.availableLoadsKg.isNullOrEmpty() && grid.stepKg <= 0) return null
        if (entry == "external") return LoadAxis({ it }, { it }, { planned, anchor -> nearbyLoads(planned, grid, false, anchor) })
        if (referenceKg == null || referenceKg <= 0) return null
        return when (entry) {
            "added" -> LoadAxis({ referenceKg + it }, { it - referenceKg }, { planned, anchor -> nearbyLoads(planned, grid, true, anchor) })
            "assistance" -> LoadAxis(
                { referenceKg - it },
                { referenceKg - it },
                { planned, anchor -> nearbyLoads(planned, grid, true, anchor).filter { referenceKg - it > EPSILON } }
            )
            else -> null
        }
    }

    private fun nearbyLoads(planned: Double, grid: LoadGrid, zeroAllowed: Boolean, anchor: Double? = null): List<Double> {
        val usable = { load: Double -> if (zeroAllowed) load >= -EPSILON else load > EPSILON }
        val reach = LOAD_REACH_STEPS * maxOf(grid.stepKg, abs(planned) * 0.05, 0.5)
        val validAnchor = anchor?.takeIf { it.isFinite() && usable(it) }
        val listed = grid.availableLoadsKg
        if (!listed.isNullOrEmpty()) {
            val usableListed = listed.filter(usable)
            fun keepAround(center: Double): Triple<Double?, Double?, Double> {
                val below = usableListed.filter { it <= center + EPSILON }
                val above = usableListed.filter { it >= center - EPSILON }
                return Triple(below.maxOrNull(), above.minOrNull(), center)
            }
            val windows = listOfNotNull(keepAround(planned), validAnchor?.let(::keepAround))
            val candidates = (usableListed + if (zeroAllowed) listOf(0.0) else emptyList()).distinct()
            return candidates.filter { load ->
                (zeroAllowed && load == 0.0) || windows.any { (nearestBelow, nearestAbove, center) ->
                    load == nearestBelow || load == nearestAbove || abs(load - center) <= reach
                }
            }
        }
        fun windowAround(center: Double) =
            (0..LOAD_REACH_STEPS * 2).map { i -> roundTo4(center + (i - LOAD_REACH_STEPS) * grid.stepKg) }.filter(usable)
        val raw = windowAround(planned).toMutableList()
        if (validAnchor != null && abs(validAnchor - planned) > LOAD_REACH_STEPS * grid.stepKg) {
            val snapped = roundTo4(planned + jsRound((validAnchor - planned) / grid.stepKg) * grid.stepKg)
            raw += windowAround(snapped)
        }
        val unique = mutableListOf(planned)
        for (load in raw) {
            if (unique.none { abs(it - load) <= EPSILON }) unique += load
        }
        return unique
    }

    private fun aimedInputs(base: AimedInputs, target: RepPlan, projected: Double, axis: LoadAxis?, trackRir: Boolean): AimedInputs? {
        if (base.reps == null) return null
        val goal = jsRound(target.goal)
        val planned = base.weightKg
        val plannedTotal = if (axis != null && planned != null) axis.total(planned) else null
        val idealTotal = if (plannedTotal != null && plannedTotal > 0 && projected + 30 > EPSILON) {
            plannedTotal * (projected + 30) / (target.high + target.goal + 30)
        } else null
        val anchor = if (axis != null && idealTotal != null && idealTotal > EPSILON) axis.entered(idealTotal) else null
        val loads: List<Double?> = if (axis != null && planned != null && plannedTotal != null && plannedTotal > 0) {
            axis.candidates(planned, anchor)
        } else listOf(planned)

        var bestLoad: Double? = null
        var bestReps = 0
        var bestReserve = 0
        var bestCost = Double.POSITIVE_INFINITY
        var found = false
        for (load in loads) {
            val total = if (axis != null && load != null) axis.total(load) else null
            val toFailure = if (plannedTotal != null && total != null && total > 0 && load != planned)
                plannedTotal * (projected + 30) / total - 30 else projected
            val reps = max(1, min(target.high, jsRound(toFailure - target.goal)))
            val honestReserve = max(0, jsRound(toFailure - reps))
            val reserve = min(5, honestReserve)
            val cost = LOAD_CHANGE_WEIGHT * abs(toFailure - projected) + max(0, target.low - reps) + abs(honestReserve - goal)
            if (!found || cost < bestCost - EPSILON) {
                found = true
                bestLoad = load; bestReps = reps; bestReserve = reserve; bestCost = cost
            }
        }
        if (!found) return null
        if (bestLoad == planned && bestReps == base.reps && bestReserve == goal) return base
        val effort = if (trackRir) effortPatch(bestReserve) else (base.rpe to base.rir)
        return AimedInputs(bestLoad, bestReps, effort.first, effort.second)
    }

    /** RPE and RIR for a reserve: 5 or more reads as "5+" with no RPE. */
    private fun effortPatch(value: Int): Pair<Double?, String?> =
        if (value >= 5) null to "5+" else (10.0 - value) to value.toString()

    /** JavaScript's Math.round (halves toward +∞), so both devices land on the same whole number. */
    private fun jsRound(value: Double): Int = floor(value + 0.5).toInt()

    private fun roundTo4(value: Double): Double = Math.round(value * 10_000.0) / 10_000.0

    private const val STRAIGHT = "straight"
    private const val PAUSE = "pause"
    private const val TEMPO = "tempo"
    private const val DEFAULT_RESERVE = 2.0
    private const val EPSILON = 1e-6
    private const val MAX_DROP_PER_SET = 3.0
    private const val LOAD_REACH_STEPS = 8
    private const val LOAD_CHANGE_WEIGHT = 0.5
    private const val SMALL_SURPLUS_CARRY = 0.45
    private const val FATIGUE_ALLOWANCE_REPS = 1.1
    private val RESERVE_RANGE = Regex("^(\\d+(?:\\.\\d+)?)\\s*(?:(?:-|–|—|to)\\s*(\\d+(?:\\.\\d+)?)|\\+)?$", RegexOption.IGNORE_CASE)
    private val OPEN_REPS = Regex("\\b(?:amrap|max(?:imum)?\\s+reps?|to\\s+failure|failure)\\b", RegexOption.IGNORE_CASE)
}
