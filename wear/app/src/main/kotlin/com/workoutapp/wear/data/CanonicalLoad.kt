package com.workoutapp.wear.data

import com.workoutapp.wear.ui.OtherRows
import com.workoutapp.wear.ui.carriedLoadKg
import com.workoutapp.wear.ui.liveAim
import com.workoutapp.wear.ui.resolveLoadEntry
import com.workoutapp.wear.ui.startingLoadKg

private val EDITABLE_LOAD_MODES = setOf("external", "added", "assistance")

/** Preserves canonical kg when the UI submits an untouched or gym-listed display load. */
internal fun resolveCanonicalWeightKg(
    snapshot: WorkoutSnapshot,
    exercise: WorkoutExercise,
    set: WorkoutSet,
    setIndex: Int,
    isWarmup: Boolean,
    displayWeight: Double?
): Double? {
    val loadEditable = resolveLoadEntry(exercise, set, isWarmup) in EDITABLE_LOAD_MODES
    val baselineKg = if (snapshot.session.isAdHoc) set.weightKg else {
        val carriedKg = if (setIndex >= 0 && !isWarmup && loadEditable)
            carriedLoadKg(exercise, setIndex, OtherRows.of(snapshot.session, exercise)) else null
        val aim = if (setIndex >= 0 && !isWarmup) liveAim(snapshot, exercise)[setIndex] else null
        startingLoadKg(set, aim, carriedKg)
    }
    val baselineDisplay = baselineKg?.let { if (snapshot.unit == "lb") it * WorkoutRepository.LB_PER_KG else it }
    val listedKg = if (!loadEditable) null else displayWeight?.let { entered ->
        exercise.availableLoadsKg?.map { load ->
            load to kotlin.math.abs((if (snapshot.unit == "lb") load * WorkoutRepository.LB_PER_KG else load) - entered)
        }?.filter { (_, diff) -> diff < 0.005 }?.minByOrNull { (_, diff) -> diff }?.first
    }
    return if (displayWeight != null && baselineDisplay != null && kotlin.math.abs(displayWeight - baselineDisplay) < 1e-9)
        baselineKg else listedKg ?: displayWeight?.let { if (snapshot.unit == "lb") it / WorkoutRepository.LB_PER_KG else it }
}
