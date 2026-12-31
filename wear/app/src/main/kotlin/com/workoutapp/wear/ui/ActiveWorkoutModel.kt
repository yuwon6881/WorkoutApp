package com.workoutapp.wear.ui

import com.workoutapp.wear.data.RestPolicy
import com.workoutapp.wear.data.RirPolicy
import com.workoutapp.wear.data.SetPrescription
import com.workoutapp.wear.data.WorkoutExercise
import com.workoutapp.wear.data.WorkoutRepository
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.data.WorkoutSet
import com.workoutapp.wear.data.WorkoutSnapshot
import kotlin.math.roundToInt

/** Everything the set page needs, derived once from the persisted snapshot. */
data class ActiveSetModel(
    val exercise: WorkoutExercise,
    val set: WorkoutSet?,
    /** Working-set ordinal (1..N), or warm-up ordinal (1..W) while on a warm-up. */
    val setNumber: Int,
    /** Total working sets (or total warm-ups while on a warm-up). */
    val setCount: Int,
    val warmup: Boolean,
    val technique: String? = null,
    /** The superset position (A1, A2) the phone shows, or null when the exercise is not paired. */
    val superset: String? = null,
    val percentLoad: String? = null,
    val targetReps: String?,
    val targetRir: String?,
    val startingReps: Int?,
    /** Display-unit load the editor starts from; null means no load is known yet. */
    val startingLoad: Double?,
    val suggestedLoad: Double?,
    /** Display-unit load carried forward from an earlier logged working set when no load was prefilled. */
    val carriedLoad: Double? = null,
    val loadStep: Double,
    /** Bodyweight and reps-only sets carry their stored load through untouched instead of offering an editor. */
    val loadEditable: Boolean,
    val resistanceMode: String,
    val loadLabel: String,
    val startingRir: String?,
    /** A timed hold logs seconds and has no reps or reps in reserve. */
    val timed: Boolean = false,
    val startingSeconds: Int? = null,
    /** Seconds the timed set counts down to; null counts up until stopped. */
    val targetSeconds: Int? = null,
    /** False when the account hides reps in reserve: no RIR target or editor is shown. */
    val trackRir: Boolean = true,
    val availableLoads: List<Double> = emptyList(),
    /** Display-unit load of the first upcoming working set while on a warm-up, so the lifter knows what they are ramping to. */
    val upcomingWorkingLoad: Double? = null,
    /** Last session's performed weight/reps/RIR for this set to justify the current load. */
    val previousSummary: String? = null,
    /** Shorter form of [previousSummary] (weight × reps) for compact screens and adjuster captions. */
    val previousCompact: String? = null,
    /** Without the unit too, which the load tile already names, for a face with no room for it. */
    val previousBare: String? = null,
    /** Last time was at another gym: this one had nothing for the set. */
    val previousFromOtherGym: Boolean = false,
    /** An empty workout started on the phone has no set yet; exercises are added there, so the watch waits. */
    val awaitingExercises: Boolean = false,
    val manualEntry: Boolean = false
) {
    /** Names where last time's figures were lifted, whatever the weight beside them has since been taken from. */
    val previousLabel: String get() = if (previousFromOtherGym) "Other gym" else "Last"
}

data class NextUp(
    val exerciseName: String,
    val detail: String,
    val shortDetail: String = detail,
    val loadDetail: String? = null,
    val workingLoadDetail: String? = null,
    /** The lifter moves to another exercise for this set, so its name matters more than the set's number. */
    val changesExercise: Boolean = false
) {
    /** Candidate lines for the rest screen, richest first, so FittedText picks the best fit without clipping. */
    fun detailForms(compact: Boolean): List<String> = when {
        compact -> listOfNotNull(
            loadDetail?.let { "$shortDetail · $it" },
            workingLoadDetail?.let { "$shortDetail · work $it" },
            shortDetail,
            detail
        ).distinct()
        else -> listOfNotNull(
            loadDetail?.let { "$detail · $it" },
            loadDetail?.let { "$shortDetail · $it" },
            workingLoadDetail?.let { "$detail · work $it" },
            workingLoadDetail?.let { "$shortDetail · work $it" },
            detail,
            shortDetail
        ).distinct()
    }
}

data class WorkoutProgress(val doneSets: Int, val plannedSets: Int) {
    val fraction: Float get() = if (plannedSets <= 0) 0f else (doneSets.toFloat() / plannedSets).coerceIn(0f, 1f)
}

fun activeExercise(snapshot: WorkoutSnapshot): WorkoutExercise {
    val exercises = snapshot.session.exercises
    return exercises.firstOrNull { it.id == snapshot.activeExerciseId }
        ?: exercises.firstOrNull { row -> row.sets.any { !it.done } }
        ?: exercises.firstOrNull()
        ?: WorkoutExercise(name = "No exercises yet")
}

/** True until the phone adds a set: an empty workout, or exercises whose sets were all removed. */
fun awaitingExercises(session: WorkoutSession): Boolean = session.exercises.none { it.sets.isNotEmpty() }

fun activeSetModel(snapshot: WorkoutSnapshot): ActiveSetModel {
    val exercise = activeExercise(snapshot)
    val setIndex = exercise.sets.indexOfFirst { !it.done }
    val set = if (setIndex >= 0) exercise.sets[setIndex] else null
    val prescription = if (setIndex >= 0) exercise.prescription.getOrNull(setIndex) else null
    val manual = snapshot.session.isAdHoc
    val unit = snapshot.unit
    val stepKg = resolvedLoadStepKg(exercise, unit)
    val warmup = set != null && isWarmupSet(exercise, setIndex)
    val mode = resolveLoadEntry(exercise, set, warmup)
    val loadEditable = mode in EDITABLE_LOAD_MODES
    val timed = exercise.trackingMode == "duration"
    val technique = if (!warmup) setTechniqueLabel(prescription) else null
    val percentLoad = if (!manual && !warmup) percentageLoadText(prescription) else null

    val warmupCount = exercise.sets.indices.count { isWarmupSet(exercise, it) }
    val workingCount = exercise.sets.size - warmupCount
    val (setNumber, setCount) = when {
        set == null -> (workingCount.takeIf { it > 0 } ?: exercise.sets.size) to (workingCount.takeIf { it > 0 } ?: exercise.sets.size)
        warmup -> exercise.sets.indices.take(setIndex + 1).count { isWarmupSet(exercise, it) } to warmupCount
        else -> exercise.sets.indices.take(setIndex + 1).count { !isWarmupSet(exercise, it) } to workingCount
    }

    val carriedKg = if (!manual && set != null && !warmup && loadEditable)
        carriedLoadKg(exercise, setIndex, OtherRows.of(snapshot.session, exercise)) else null
    // Logged sets re-aim the later sets of their kind, as on the phone; the aim is only a starting value.
    val aim = if (set != null && !warmup) liveAim(snapshot, exercise)[setIndex] else null

    val startingLoadKg = if (manual) set?.weightKg else startingLoadKg(set, aim, carriedKg)
    val derivedRir = if (snapshot.trackRir && aim != null) rirFrom(aim.rir, aim.rpe)
        else rirFrom(set?.rir, set?.rpe)
    val upcomingWorkingKg = if (!manual && warmup && loadEditable) upcomingWorkingLoadKg(exercise, snapshot) else null
    val previous = if (!manual && !warmup && !timed) {
        previousSetSummary(set?.suggestion, mode, exercise.weightBasis, unit, snapshot.trackRir)
    } else null

    return ActiveSetModel(
        exercise = exercise,
        set = set,
        setNumber = setNumber,
        setCount = setCount,
        warmup = warmup,
        technique = technique,
        superset = RestPolicy.supersetLabel(snapshot.session, exercise),
        percentLoad = percentLoad,
        targetReps = if (manual) null else if (timed) timedTargetText(prescription) else targetRepsText(prescription),
        targetRir = if (!manual && snapshot.trackRir && !timed && !warmup) targetRirText(prescription) else null,
        startingReps = if (manual) set?.reps else startingReps(set, aim, prescription),
        startingLoad = startingLoadKg?.let { kgToDisplay(it, unit) },
        suggestedLoad = if (!manual) set?.suggestion?.suggestedLoadKg?.takeIf { set.weightKg == null }?.let { kgToDisplay(it, unit) } else null,
        carriedLoad = carriedKg?.let { kgToDisplay(it, unit) },
        loadStep = kgToDisplay(stepKg, unit),
        loadEditable = loadEditable,
        resistanceMode = mode,
        loadLabel = when (mode) {
            "added" -> "Added load"
            "assistance" -> "Assistance"
            "bodyweight" -> "Bodyweight"
            "reps_only" -> "Reps only"
            else -> if (exercise.weightBasis == "per_side") "Load/side" else "Load"
        },
        startingRir = derivedRir,
        timed = timed,
        startingSeconds = set?.durationSeconds,
        targetSeconds = if (!manual && timed) timedTargetSeconds(prescription) else null,
        trackRir = snapshot.trackRir,
        availableLoads = availableLoadsFor(exercise, mode, unit),
        upcomingWorkingLoad = upcomingWorkingKg?.let { kgToDisplay(it, unit) },
        previousSummary = previous?.full,
        previousCompact = previous?.compact,
        previousBare = previous?.bare,
        previousFromOtherGym = set?.suggestion?.fromOtherGym == true,
        awaitingExercises = awaitingExercises(snapshot.session),
        manualEntry = manual
    )
}

/**
 * The reps a set opens with, or null where nobody has said: a set for as many as possible, or one the plan gives
 * no reps. Those are asked for before the set is logged; a number made up here would be saved as performed.
 */
private fun startingReps(set: WorkoutSet?, aim: AimedInputs?, prescription: SetPrescription?): Int? {
    val known = aim?.reps ?: set?.reps
    val planned = if (LiveAim.hasOpenReps(prescription)) null
        else set?.suggestion?.suggestedReps?.takeIf { it > 0 } ?: prescription?.repMin?.takeIf { it > 0 }
    return (known ?: planned)?.coerceIn(MIN_REPS, MAX_REPS)
}

private fun upcomingWorkingLoadKg(exercise: WorkoutExercise, snapshot: WorkoutSnapshot): Double? {
    val workingIndex = exercise.sets.indices.firstOrNull { !isWarmupSet(exercise, it) && !exercise.sets[it].done }
        ?: exercise.sets.indices.firstOrNull { !isWarmupSet(exercise, it) }
        ?: return exercise.progression?.suggestedKg
    val workingSet = exercise.sets[workingIndex]
    val aim = liveAim(snapshot, exercise)[workingIndex]
    return aim?.weightKg ?: workingSet.weightKg ?: workingSet.suggestion?.suggestedLoadKg ?: exercise.progression?.suggestedKg
}

private fun formatSignedUnitLoad(loadDisplay: Double, mode: String, weightBasis: String, unit: String): String {
    val number = formatLoad(loadDisplay)
    val unitSuffix = if (weightBasis == "per_side" && mode == "external") "$unit/side" else unit
    return when {
        loadDisplay == 0.0 -> "0 $unitSuffix"
        mode == "added" -> "+$number $unitSuffix"
        mode == "assistance" -> "−$number $unitSuffix"
        else -> "$number $unitSuffix"
    }
}

/** Last time's result for a set, from the fullest wording to the shortest. */
private data class PreviousResult(val full: String, val compact: String, val bare: String)

private fun previousSetSummary(
    suggestion: com.workoutapp.wear.data.SetSuggestion?,
    mode: String,
    weightBasis: String,
    unit: String,
    trackRir: Boolean
): PreviousResult? {
    suggestion ?: return null
    val reps = suggestion.previousReps?.takeIf { it > 0 }
    val loadKg = suggestion.previousLoadKg
    val loadPart = when {
        loadKg != null && mode in EDITABLE_LOAD_MODES -> formatSignedUnitLoad(kgToDisplay(loadKg, unit), mode, weightBasis, unit)
        mode == "bodyweight" -> "BW"
        else -> null
    }
    val base = when {
        loadPart != null && reps != null -> "$loadPart × $reps"
        loadPart != null -> loadPart
        reps != null -> plural(reps, "rep")
        else -> return null
    }
    val rir = if (trackRir) rirFrom(suggestion.previousRir, suggestion.previousRpe) else null
    return PreviousResult(
        full = if (rir != null) "$base · $rir RIR" else base,
        compact = base,
        bare = if (loadPart != null && reps != null) "${loadPart.substringBefore(' ')} × $reps" else base
    )
}

private fun availableLoadsFor(exercise: WorkoutExercise, mode: String, unit: String): List<Double> {
    val listed = exercise.availableLoadsKg.orEmpty()
    if (listed.isEmpty()) return emptyList()
    // Bodyweight alone (+0 / no assistance) is always reachable on a load list, matching the server and LiveAim.
    val withZero = if ((mode == "added" || mode == "assistance") && listed.none { it == 0.0 }) listed + 0.0 else listed
    return withZero.distinct().sorted().map { kgToDisplay(it, unit) }
}

/**
 * Mirrors `loadEntryFor` in `web/src/lib/resistanceVariant.ts`: the exercise's load model and name
 * decide whether load is entered (so external-exercise warm-ups stay editable even though the server
 * stamps `resistanceMode = "bodyweight"` on them). Non-warmup sets keep an explicit non-external
 * `set.resistanceMode` when an older snapshot omitted `exercise.loadModel`.
 */
fun resolveLoadEntry(exercise: WorkoutExercise, set: WorkoutSet?, warmup: Boolean): String {
    val name = exercise.name
    return when (exercise.loadModel) {
        "full_bodyweight" -> when {
            ASSISTED_REGEX.containsMatchIn(name) -> "assistance"
            WEIGHTED_REGEX.containsMatchIn(name) -> "added"
            else -> "bodyweight"
        }
        "bodyweight_context_only", "reps_only" -> "reps_only"
        else -> {
            val setMode = set?.resistanceMode
            if (!warmup && setMode != null && setMode != "external") setMode
            else if (ASSISTED_REGEX.containsMatchIn(name)) "assistance"
            else "external"
        }
    }
}

/** Mirrors `ResistanceVariant.LoadIsHelp` on the server: whether the entered number is help taken off the lift. */
fun loadIsHelp(loadModel: String, resistanceMode: String?, name: String): Boolean =
    resistanceMode == "assistance" || (loadModel == "external" && ASSISTED_REGEX.containsMatchIn(name))

/** The live re-aim of an exercise's unlogged working sets, keyed by set index (see [LiveAim]). */
fun liveAim(snapshot: WorkoutSnapshot, exercise: WorkoutExercise): Map<Int, AimedInputs> =
    if (snapshot.session.isAdHoc) emptyMap()
    else LiveAim.aimedSets(exercise, snapshot.trackRir, snapshot.session.bodyWeight?.referenceKg, snapshot.unit,
        OtherRows.of(snapshot.session, exercise))

/** The canonical load a set starts from: the live aim, else the stored or suggested load, else the carried one. */
fun startingLoadKg(set: WorkoutSet?, aim: AimedInputs?, carriedKg: Double?): Double? =
    (if (aim != null) aim.weightKg else set?.weightKg ?: set?.suggestion?.suggestedLoadKg) ?: carriedKg

/** The server's technique key (`api/Domain/SetTechniques.cs`) for a prescribed set, or null for a straight set. */
fun setTechniqueKey(prescription: SetPrescription?): String? {
    val notes = prescription?.notes?.takeIf { it.isNotBlank() } ?: return null
    if (prescription.warmup) return null
    return TECHNIQUES.firstOrNull { it.pattern.containsMatchIn(notes) }?.key
}

/** Mirrors `isRelativePercentLoad` in `web/src/lib/oneRepMax.ts`: a percentage of an earlier set, not of 1RM. */
fun isRelativePercentLoad(prescription: SetPrescription?): Boolean =
    RELATIVE_PERCENT_NOTE_REGEX.containsMatchIn(prescription?.notes.orEmpty()) ||
        RELATIVE_PERCENT_TEXT_REGEX.containsMatchIn(prescription?.loadText.orEmpty())

/** Mirrors `isPercentLoad` in `web/src/lib/oneRepMax.ts`: a printed %1RM value or band. */
fun isPercentLoad(prescription: SetPrescription?): Boolean {
    if (isRelativePercentLoad(prescription)) return false
    val text = prescription?.loadText.orEmpty()
    if (!PERCENT_1RM_REGEX.matches(text)) return false
    val numbers = NUMBER_REGEX.findAll(text.substringBefore('%')).map { it.value.toDouble() }.toList()
    val low = numbers.firstOrNull() ?: return false
    val high = numbers.getOrNull(1) ?: low
    return low >= 10 && high <= 125 && high >= low
}

/** Mirrors `web/src/lib/setTechnique.ts`: compact watch label for prescribed intensity techniques. */
fun setTechniqueLabel(prescription: SetPrescription?): String? {
    val notes = prescription?.notes?.takeIf { it.isNotBlank() } ?: return null
    if (prescription.warmup) return null
    return TECHNIQUES.firstOrNull { it.pattern.containsMatchIn(notes) }?.label
}

/** Mirrors `web/src/lib/oneRepMax.ts`: surfaces printed percentage prescriptions (e.g. "75% 1RM"). */
fun percentageLoadText(prescription: SetPrescription?): String? {
    val text = prescription?.loadText?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    if (!PERCENT_NUMBER_REGEX.containsMatchIn(text)) return null
    val notes = prescription.notes.orEmpty()
    if (RELATIVE_PERCENT_NOTE_REGEX.containsMatchIn(notes) && BARE_PERCENT_REGEX.matches(text)) {
        return "$text of top set"
    }
    if (PERCENT_1RM_REGEX.matches(text) && isPercentLoad(prescription) && !ONE_RM_REGEX.containsMatchIn(text)) {
        return "$text 1RM"
    }
    return text
}

/** Load to submit for a set whose load is not edited on the watch: the stored value, in display units. */
fun passthroughLoad(set: WorkoutSet?, unit: String): Double? = set?.weightKg?.let { kgToDisplay(it, unit) }

/**
 * What the set page will show once rest ends, so the rest screen can preview it including its working weight. With a
 * finished exercise open to look back at, that is still the set the workout goes on to.
 */
fun nextUp(snapshot: WorkoutSnapshot, model: ActiveSetModel = activeSetModel(snapshot)): NextUp? {
    if (model.set == null) {
        val next = RestPolicy.openExerciseId(snapshot.session, model.exercise.id)
        return if (next == model.exercise.id) null else nextUp(snapshot.copy(activeExerciseId = next))
    }
    val (detail, shortDetail) = when {
        model.warmup && model.setCount > 1 -> "Next · warm-up ${model.setNumber}" to "Warm-up ${model.setNumber}"
        model.warmup -> "Next · warm-up" to "Warm-up"
        else -> "Next · set ${model.setNumber} of ${model.setCount}" to "Set ${model.setNumber}/${model.setCount}"
    }
    val loadDetail = if (model.loadEditable) {
        model.startingLoad?.let { formatSignedUnitLoad(it, model.resistanceMode, model.exercise.weightBasis, snapshot.unit) }
    } else null
    val workingLoadDetail = if (model.warmup && model.loadEditable) {
        model.upcomingWorkingLoad?.let { formatSignedUnitLoad(it, model.resistanceMode, model.exercise.weightBasis, snapshot.unit) }
    } else null
    return NextUp(
        model.exercise.name, detail, shortDetail, loadDetail = loadDetail, workingLoadDetail = workingLoadDetail,
        changesExercise = model.exercise.sets.none { it.done } || model.superset != null
    )
}

fun workoutProgress(session: WorkoutSession): WorkoutProgress {
    val working = session.exercises.flatMap { exercise ->
        exercise.sets.indices.filterNot { isWarmupSet(exercise, it) }.map { exercise.sets[it] }
    }
    return WorkoutProgress(doneSets = working.count { it.done }, plannedSets = working.size)
}

/** Per-exercise progress matching [workoutProgress]: counts working sets, falling back to all sets if warm-ups only. */
fun exerciseProgress(exercise: WorkoutExercise): WorkoutProgress {
    val working = exercise.sets.indices.filterNot { isWarmupSet(exercise, it) }.map { exercise.sets[it] }
    val target = if (working.isNotEmpty()) working else exercise.sets
    return WorkoutProgress(doneSets = target.count { it.done }, plannedSets = target.size)
}

/** The count, plus the consequence only when there is one: unlogged sets are left out of the saved workout. */
fun finishConfirmationMessage(doneSets: Int, plannedSets: Int): String =
    if (doneSets >= plannedSets) "All ${plural(plannedSets, "set")} logged."
    else "$doneSets of ${plural(plannedSets, "set")} logged.\nThe rest are skipped."

fun finishConfirmationMessage(progress: WorkoutProgress): String =
    finishConfirmationMessage(progress.doneSets, progress.plannedSets)

fun finishConfirmationMessage(session: WorkoutSession, progress: WorkoutProgress): String =
    if (!session.isAdHoc) finishConfirmationMessage(progress)
    else "Save ${plural(progress.doneSets, "working set")}." +
        if (allSetsLogged(session)) "" else "\nUnlogged sets won’t be saved."

fun allSetsLogged(session: WorkoutSession): Boolean = session.exercises.none { row -> row.sets.any { !it.done } }

fun nextIncompleteExercise(session: WorkoutSession, afterId: String): WorkoutExercise? {
    val start = session.exercises.indexOfFirst { it.id == afterId }
    val ordered = session.exercises.drop(start + 1) + session.exercises.take(start + 1)
    return ordered.firstOrNull { row -> row.sets.any { !it.done } }
}

/**
 * Load carried forward from the most recent logged working set of the same kind, when no load or %1RM is prescribed:
 * this row's own, else (with nothing of its own to go by at this gym) the movement's other rows' ([OtherRows]).
 */
fun carriedLoadKg(exercise: WorkoutExercise, setIndex: Int, others: List<WorkoutExercise> = emptyList()): Double? {
    val set = exercise.sets.getOrNull(setIndex) ?: return null
    val plan = exercise.prescription.getOrNull(setIndex)
    if (isWarmupSet(exercise, setIndex) || set.weightKg != null || set.suggestion?.suggestedLoadKg != null) return null
    if (isPercentLoad(plan) || isRelativePercentLoad(plan) || percentageLoadText(plan) != null) return null
    val kind = setKindKey(exercise, setIndex)
    return exercise.sets.indices.take(setIndex)
        .lastOrNull { idx ->
            val prev = exercise.sets[idx]
            prev.done && !isWarmupSet(exercise, idx) && setKindKey(exercise, idx) == kind && prev.weightKg != null
        }
        ?.let { exercise.sets[it].weightKg }
        ?: OtherRows.loadFor(exercise, setIndex, others)
}

/** Shared step resolution for the load editor and live re-aiming; preserves explicit 0 (fixed load / list-backed). */
fun resolvedLoadStepKg(exercise: WorkoutExercise, unit: String): Double =
    exercise.loadStepKg
        ?: if (!exercise.availableLoadsKg.isNullOrEmpty()) 0.0
        else exercise.progression?.stepKg?.takeIf { it > 0 } ?: defaultStepKg(unit)

private fun rirFrom(rir: String?, rpe: Double?): String? =
    rir?.takeIf { it in RirPolicy.choices }
        ?: rpe?.let { value ->
            val reserve = (10.0 - value).roundToInt()
            when {
                reserve >= 5 -> "5+"
                reserve in 0..4 -> reserve.toString()
                else -> null
            }
        }

internal fun isWarmupSet(exercise: WorkoutExercise, index: Int): Boolean {
    val set = exercise.sets.getOrNull(index) ?: return false
    return set.warmup || exercise.prescription.getOrNull(index)?.warmup == true
}

internal fun setKindKey(exercise: WorkoutExercise, index: Int): String {
    if (isWarmupSet(exercise, index)) return "warmup"
    return setTechniqueKey(exercise.prescription.getOrNull(index)) ?: "straight"
}

/** The step for an exercise with no resolved rule, matching the server's Progression.DefaultStep. */
private fun defaultStepKg(unit: String): Double = if (unit == "lb") 5 / WorkoutRepository.LB_PER_KG else 2.5
private val EDITABLE_LOAD_MODES = setOf("external", "added", "assistance")
private val ASSISTED_REGEX = Regex("\\bassist(?:ed|ance)?\\b", RegexOption.IGNORE_CASE)
private val WEIGHTED_REGEX = Regex("\\bweighted\\b", RegexOption.IGNORE_CASE)
private val PERCENT_NUMBER_REGEX = Regex("\\d\\s*%")
private val RELATIVE_PERCENT_NOTE_REGEX = Regex("percentage of top set", RegexOption.IGNORE_CASE)
private val BARE_PERCENT_REGEX = Regex("^\\s*\\d+(?:\\.\\d+)?(?:\\s*[-–]\\s*\\d+(?:\\.\\d+)?)?\\s*%\\s*$")
private val PERCENT_1RM_REGEX = Regex("^\\s*\\d+(?:\\.\\d+)?(?:\\s*[-–]\\s*\\d+(?:\\.\\d+)?)?\\s*%\\s*(?:1\\s*RM)?\\s*$", RegexOption.IGNORE_CASE)
private val ONE_RM_REGEX = Regex("1\\s*rm", RegexOption.IGNORE_CASE)
private val NUMBER_REGEX = Regex("\\d+(?:\\.\\d+)?")
private val RELATIVE_PERCENT_TEXT_REGEX = Regex(
    "%\\s+of\\s+(?:(?:the\\s+)?(?:weight|load)\\s+(?:used\\s+(?:on|for)|you\\s+used\\s+(?:on|for))\\s+)?(?:(?:the|your)\\s+)?(?:top|previous|amrap)\\s+set\\b",
    RegexOption.IGNORE_CASE
)

/** Keys match the server's SetTechniques, so each partials variant is its own kind, as the phone groups them. */
private class Technique(val key: String, val label: String, val pattern: Regex)
private val TECHNIQUES = listOf(
    Technique("dropset", "Drop", Regex("\\bdrop\\s?sets?\\b", RegexOption.IGNORE_CASE)),
    Technique("myoreps", "Myo", Regex("\\bmyo[- ]?reps?\\b", RegexOption.IGNORE_CASE)),
    Technique("lengthenedPartials", "Partials", Regex("\\b(?:lengthened|long[- ]length)\\s+partials?\\b", RegexOption.IGNORE_CASE)),
    Technique("integratedPartials", "Partials", Regex("\\bintegrated\\s+partials?\\b", RegexOption.IGNORE_CASE)),
    Technique("partials", "Partials", Regex("\\bpartials?\\b|\\bhalf[- ]?rom\\b|\\bhalf\\s+reps?\\b", RegexOption.IGNORE_CASE)),
    Technique("pause", "Pause", Regex("\\bpause set\\b", RegexOption.IGNORE_CASE)),
    Technique("tempo", "Tempo", Regex("\\btempo set\\b", RegexOption.IGNORE_CASE))
)

/** The set the lifter can take back from the overview: the last one this watch logged, while it is still logged. */
data class UndoableSet(val exerciseName: String, val summary: String)

fun undoableSet(snapshot: WorkoutSnapshot): UndoableSet? {
    val setId = snapshot.lastLoggedSetId ?: return null
    if (!snapshot.session.active || snapshot.pendingFinish) return null
    val exercise = snapshot.session.exercises.firstOrNull { row -> row.sets.any { it.id == setId } } ?: return null
    val set = exercise.sets.first { it.id == setId }
    if (!set.done) return null
    // As the load was entered: the server marks a warm-up of any exercise "bodyweight".
    val mode = resolveLoadEntry(exercise, set, isWarmupSet(exercise, exercise.sets.indexOf(set)))
    val load = set.weightKg?.let { formatSignedUnitLoad(kgToDisplay(it, snapshot.unit), mode, exercise.weightBasis, snapshot.unit) }
    val summary = listOfNotNull(set.reps?.let { plural(it, "rep") }, set.durationSeconds?.let(::formatSetSeconds), load).joinToString(" · ").ifEmpty { "Logged set" }
    return UndoableSet(exercise.name, summary)
}
