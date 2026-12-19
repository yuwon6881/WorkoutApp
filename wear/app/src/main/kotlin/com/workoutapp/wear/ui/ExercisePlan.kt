package com.workoutapp.wear.ui

import com.workoutapp.wear.data.RestPolicy
import com.workoutapp.wear.data.WorkoutSnapshot

/** Where an exercise stands in the running workout. */
enum class ExercisePlace { Done, Now, Next, Later }

/** One exercise on the overview: where it stands, and what is left to do there, fullest wording first. */
data class ExercisePlan(val place: ExercisePlace, val lines: List<String>)

/**
 * The overview's exercise rows, by exercise id. What is coming is worth reading before it arrives (to fetch
 * the dumbbells, or to load the bar), so a row says its reps and load and not only how many sets it has.
 */
fun exercisePlans(snapshot: WorkoutSnapshot, currentId: String): Map<String, ExercisePlan> {
    val session = snapshot.session
    val nextId = upcomingExerciseId(snapshot, currentId)
    return session.exercises.associate { exercise ->
        val progress = exerciseProgress(exercise)
        val done = exercise.sets.isNotEmpty() && exercise.sets.all { it.done }
        val place = when {
            done -> ExercisePlace.Done
            exercise.id == currentId -> ExercisePlace.Now
            exercise.id == nextId -> ExercisePlace.Next
            else -> ExercisePlace.Later
        }
        val position = RestPolicy.supersetLabel(session, exercise)
        val sets = when {
            done || (progress.doneSets == 0 && place != ExercisePlace.Now) -> plural(progress.plannedSets, "set")
            else -> "${progress.doneSets} of ${plural(progress.plannedSets, "set")}"
        }
        val lead = listOfNotNull(position, when (place) {
            ExercisePlace.Now -> "Now"
            ExercisePlace.Next -> "Next"
            ExercisePlace.Done -> "Done"
            ExercisePlace.Later -> null
        })
        // The exercise that is on has its reps and load on the set page, one swipe away.
        val (reps, load) = if (done || place == ExercisePlace.Now) null to null
            else workingTarget(snapshot.copy(activeExerciseId = exercise.id))
        val untouched = progress.doneSets == 0
        // "3 × 8–10" is the lifter's shorthand, and keeps a row to one line beside its load.
        val work = when {
            reps == null -> sets
            untouched -> "${progress.plannedSets} × ${reps.removeSuffix(" reps")}"
            else -> "$sets · $reps"
        }
        val lines = listOf(lead + listOfNotNull(work, load), lead + work, lead + sets, lead.takeLast(1) + sets, listOf(work), listOf(sets))
            .map { it.joinToString(" · ") }
            .distinct()
        exercise.id to ExercisePlan(place, lines)
    }
}

/** The exercise the workout turns to once the current one needs nothing more, or its superset partner straight away. */
private fun upcomingExerciseId(snapshot: WorkoutSnapshot, currentId: String): String? {
    val session = snapshot.session
    val current = session.exercises.firstOrNull { it.id == currentId } ?: return null
    val openSet = current.sets.firstOrNull { !it.done }
    val afterThisSet = openSet?.let { RestPolicy.nextSet(session, currentId, it.id)?.exercise?.id }
    if (afterThisSet != null && afterThisSet != currentId) return afterThisSet
    return nextIncompleteExercise(session, currentId)?.id?.takeIf { it != currentId }
}

/** Reps and load of the next working set, even while a warm-up comes first. */
private fun workingTarget(snapshot: WorkoutSnapshot): Pair<String?, String?> {
    val model = activeSetModel(snapshot)
    if (model.set == null) return null to null
    val plan = model.exercise.sets.indices
        .firstOrNull { index -> !model.exercise.sets[index].done && !model.exercise.sets[index].warmup && model.exercise.prescription.getOrNull(index)?.warmup != true }
        ?.let { model.exercise.prescription.getOrNull(it) }
    val reps = when {
        model.timed -> model.targetReps
        model.manualEntry -> null
        else -> targetRepsText(plan)?.let { if (it.last().isDigit()) "$it reps" else it }
    }
    val load = (if (model.warmup) model.upcomingWorkingLoad else model.startingLoad)
        ?.takeIf { model.loadEditable }
        ?.let { "${loadTileValue(model, it)} ${loadTileCaption(model, snapshot.unit)}" }
    return reps to load
}
