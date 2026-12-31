package com.workoutapp.wear.data

data class ActiveWorkoutResponse(
    val unit: String = "kg",
    val restSeconds: Int = 90,
    /** Null from a server that predates the setting, which means RIR is tracked. */
    val trackRir: Boolean? = null,
    val session: WorkoutSession? = null,
    /** The workout to start when none is open; null when nothing is planned, or from a server that predates it. */
    val next: NextWorkout? = null,
    /** Moves when anything outside the workout that the watch shows does; null from a server without it. */
    val settings: String? = null
)

data class WorkoutSession(
    val id: String = "",
    val name: String = "Workout",
    val active: Boolean = true,
    val startedAt: String = "",
    val finishedAt: String? = null,
    val pausedAt: String? = null,
    val pausedSeconds: Long = 0,
    val revision: Int = 0,
    val exercises: List<WorkoutExercise> = emptyList(),
    val rest: SessionRest? = null,
    /** The bodyweight frozen with the workout; weighted and assisted movements are aimed through it. */
    val bodyWeight: BodyWeightReference? = null,
    val templateId: String? = null,
    val programId: String? = null,
    val prCount: Int = 0,
    val activeExerciseId: String? = null,
    val activeExerciseUpdatedAt: String? = null,
    /** Set by the server for a workout started empty; absent from copies saved before it existed. */
    val manual: Boolean? = null
) {
    /** A planned workout whose program was deleted or edited elsewhere loses its links but not its plan. */
    val isAdHoc: Boolean get() = manual ?: (templateId == null && programId == null)
}

data class BodyWeightReference(val referenceKg: Double? = null)

data class SessionRest(
    // The server sends null when no rest has started; Gson would otherwise store null in a String.
    val generation: String? = null,
    val status: String = "idle",
    val deadlineUtc: String? = null,
    val pausedRemainingMs: Long? = null,
    val durationMs: Long? = null,
    val originDeviceId: String? = null
)

data class WorkoutExercise(
    val id: String = "",
    val name: String = "",
    val position: Int = 0,
    val prescription: List<SetPrescription> = emptyList(),
    val sets: List<WorkoutSet> = emptyList(),
    val sequenceGroup: String = "",
    val progression: Progression? = null,
    val loadModel: String = "external",
    val restSeconds: Int? = null,
    /** "duration" for timed holds, which log seconds instead of reps. */
    val trackingMode: String = "reps",
    val weightBasis: String = "total",
    val loadStepKg: Double? = null,
    val availableLoadsKg: List<Double>? = null,
    /** The library exercise, shared by two rows of one movement; null for a written name. */
    val exerciseId: String? = null
)

data class SetPrescription(
    val repMin: Int = 0,
    val repMax: Int = 0,
    val repsText: String? = null,
    val rir: String? = null,
    val targetRpe: Double? = null,
    val warmup: Boolean = false,
    /** The rest the plan gives after this set; null when it states none. */
    val restSeconds: Int? = null,
    val restText: String? = null,
    val loadText: String? = null,
    val notes: String? = null
)

data class Progression(val stepKg: Double = 2.5, val suggestedKg: Double? = null)

data class SetSuggestion(
    val suggestedLoadKg: Double? = null,
    val suggestedReps: Int? = null,
    val sourceSessionId: String? = null,
    val sourceDate: String? = null,
    val previousLoadKg: Double? = null,
    val previousReps: Int? = null,
    val previousSystemLoadKg: Double? = null,
    val previousRir: String? = null,
    val previousRpe: Double? = null,
    val reason: String? = null,
    /** This gym had nothing for the set, so it starts from another gym's sets. */
    val fromOtherGym: Boolean = false
)

data class WorkoutSet(
    val id: String = "",
    val position: Int = 0,
    val weightKg: Double? = null,
    val reps: Int? = null,
    val durationSeconds: Int? = null,
    val rpe: Double? = null,
    val rir: String? = null,
    val done: Boolean = false,
    val warmup: Boolean = false,
    val resistanceMode: String = "external",
    val suggestion: SetSuggestion? = null
)

data class WorkoutSnapshot(
    val session: WorkoutSession,
    val unit: String,
    val defaultRestSeconds: Int,
    val activeExerciseId: String? = null,
    val activeExerciseUpdatedAt: String? = null,
    val restEndsAtEpochMs: Long? = null,
    val pausedRestRemainingMs: Long? = null,
    val restDurationMs: Long? = null,
    val restGeneration: String? = null,
    val alertedRestGeneration: String? = null,
    val conflictOperationId: String? = null,
    val conflictSession: WorkoutSession? = null,
    val pendingFinish: Boolean = false,
    /** The set most recently logged on this watch, so a mis-tap can be taken back from the wrist. */
    val lastLoggedSetId: String? = null,
    /** The account hides reps in reserve; logged values pass through untouched. */
    val trackRir: Boolean = true,
    val setTimers: Map<String, SetTimerSnapshot>? = emptyMap()
)

/** Everything the store persists, published as one value so screens never pair a snapshot with a stale queue. */
data class StoreState(
    val snapshot: WorkoutSnapshot? = null,
    val pending: List<PendingOperation> = emptyList()
)

data class PendingOperation(
    val sequence: Long,
    val id: String,
    val type: String,
    val sessionId: String,
    val setId: String? = null,
    val revision: Int,
    val requestJson: String,
    val baselineJson: String,
    val createdAt: String,
    val attempted: Boolean
)

data class SetPatch(
    val weightKg: Double?,
    val reps: Int?,
    val durationSeconds: Int?,
    val rpe: Double?,
    val rir: String?,
    val done: Boolean
)

data class PairingStart(
    val pairingId: String,
    val code: String,
    val expiresAt: String
)

/**
 * The open workout's identity and revision in WorkoutApp; both null when none is open. [session] is the
 * workout the watch asked about, sent along once it has moved on. [settings] as in [ActiveWorkoutResponse].
 */
data class ActiveVersion(
    val id: String? = null,
    val revision: Int? = null,
    val session: WorkoutSession? = null,
    val settings: String? = null,
    val activeExerciseId: String? = null,
    val activeExerciseUpdatedAt: String? = null
)

data class WorkoutFocusResponse(
    val activeExerciseId: String? = null,
    val activeExerciseUpdatedAt: String? = null
)

data class PairingStatus(val status: String, val expiresAt: String)
