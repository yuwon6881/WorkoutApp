package com.workoutapp.wear.ui

import com.workoutapp.wear.data.SetPrescription
import com.workoutapp.wear.data.WorkoutExercise
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.data.WorkoutSet
import kotlin.math.abs

/**
 * Mirrors the phone's `web/src/lib/otherRows.ts`. A workout can hold one movement in two rows (a heavy one,
 * then a lighter one). Each row progresses from its own history, but a row with none at this gym need not
 * start blank once the other has sets logged today: these say when a set reads them, and which one.
 */
object OtherRows {
    /** A logged set of another row, with its plan. */
    data class RowResult(val set: WorkoutSet, val plan: SetPrescription?)

    /** The other rows of an exercise's movement in the same workout, in workout order. */
    fun of(session: WorkoutSession, exercise: WorkoutExercise): List<WorkoutExercise> =
        session.exercises.filter { it.id != exercise.id && isSameMovement(it, exercise) }

    private fun isSameMovement(left: WorkoutExercise, right: WorkoutExercise): Boolean {
        if (left.loadModel != right.loadModel) return false
        return if (left.exerciseId != null || right.exerciseId != null) left.exerciseId == right.exerciseId
        else left.name.trim().equals(right.name.trim(), ignoreCase = true)
    }

    /**
     * Whether a kind of set is left to the movement's other rows: none of that kind has history at this gym (a start
     * taken from another gym gives way to what was lifted here today), and none is logged here or holds a weight.
     * The phone knows which weights were typed; here any weight that is not the server's start counts as chosen.
     */
    fun hasNoOwnStart(exercise: WorkoutExercise, kind: String): Boolean = exercise.sets.indices.none { index ->
        val set = exercise.sets[index]
        val plan = exercise.prescription.getOrNull(index)
        setKindKey(exercise, index) == kind && (set.done ||
            (hasStartingTarget(set, plan) && set.suggestion?.fromOtherGym != true) ||
            (set.weightKg != null && !sameLoad(set.weightKg, set.suggestion?.suggestedLoadKg)))
    }

    /** The sets of one kind logged today in the movement's other rows. */
    fun results(others: List<WorkoutExercise>, kind: String): List<RowResult> = others.flatMap { row ->
        row.sets.mapIndexedNotNull { index, set ->
            if (set.done && setKindKey(row, index) == kind) RowResult(set, row.prescription.getOrNull(index)) else null
        }
    }

    /** The result planned most like a set: the nearest rep range, and of equals the last one logged. */
    internal fun closest(results: List<RowResult>, target: LiveAim.RepPlan?): RowResult? {
        var closest: RowResult? = null
        var nearest = Int.MAX_VALUE
        for (result in results) {
            val planned = LiveAim.repPlan(result.plan)
            val done = result.set.reps ?: 0
            val distance = if (target == null) 0 else abs((planned?.low ?: done) - target.low) + abs((planned?.high ?: done) - target.high)
            if (distance > nearest) continue
            closest = result
            nearest = distance
        }
        return closest
    }

    /** The load a set with no rep target to be aimed by, or a loaded hold, takes from the movement's other row. */
    fun loadFor(exercise: WorkoutExercise, setIndex: Int, others: List<WorkoutExercise>): Double? {
        val kind = setKindKey(exercise, setIndex)
        if (others.isEmpty() || !hasNoOwnStart(exercise, kind)) return null
        return closest(results(others, kind).filter { it.set.weightKg != null }, LiveAim.repPlan(exercise.prescription.getOrNull(setIndex)))
            ?.set?.weightKg
    }

    private fun sameLoad(left: Double, right: Double?): Boolean = right != null && abs(left - right) < 1e-4
}

/** Mirrors `hasStartingTarget` in `web/src/lib/setTarget.ts`: the server had something to start this set from. */
internal fun hasStartingTarget(set: WorkoutSet, plan: SetPrescription?): Boolean {
    val suggestion = set.suggestion ?: return false
    return suggestion.sourceSessionId != null || suggestion.sourceDate != null ||
        (suggestion.suggestedLoadKg != null && isPercentLoad(plan))
}
