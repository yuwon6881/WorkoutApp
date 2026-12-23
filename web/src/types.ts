// Mirrors the API contract. Loads are always kilograms on the wire; only display converts.
export type Unit = 'kg' | 'lb';
export type Theme = 'dark' | 'light';
export type Provenance = 'extracted' | 'inferred' | 'userEdited';

export type WeightBasis = 'total' | 'per_side';
export type LoadModel = 'external' | 'full_bodyweight' | 'bodyweight_context_only' | 'reps_only';
/** A timed exercise (plank, dead hang) records seconds instead of reps. */
export type TrackingMode = 'reps' | 'duration';
export type ResistanceMode = 'external' | 'bodyweight' | 'added' | 'assistance' | 'reps_only';
export type ExerciseCategory = 'Free Weights' | 'Machine' | 'Body Weight' | 'Bands';
export type GymEquipmentGroup = 'free-weights' | 'benches-racks' | 'cables' | 'machines';
/** A machine built both ways is listed once per build, grouped under its machine name. */
export type GymEquipmentItem = { key: string; label: string; group: GymEquipmentGroup; machine?: string | null; variant?: 'plate' | 'stack' | null };
export type GymExerciseOverride = 'available' | 'unavailable';
export type GymProfile = {
  id: string; name: string; missingEquipment: string[]; exerciseOverrides: Record<string, GymExerciseOverride>; revision: number; active: boolean;
};
/** The active gym in full plus the others by name; missingLabels names each missing item. */
export type GymLaunch = { active: GymProfile; profiles: { id: string; name: string }[]; missingLabels: Record<string, string> };
export type GymsView = { activeId: string; profiles: GymProfile[]; equipment: GymEquipmentItem[] };
export type Exercise = { id: string; slug: string; name: string; trackingMode?: TrackingMode; weightBasis?: WeightBasis; muscle: string; secondaryMuscles?: string[]; equipment: string; category?: ExerciseCategory; aliases: string[]; loadStepKg: number; availableLoadsKg?: number[] | null; loadSource?: 'exercise' | 'equipment' | 'app'; loadEquipmentGroup?: string | null; requires?: string[]; loadModel?: LoadModel; movementPattern?: string; source?: 'catalog' | 'custom'; isCustom?: boolean; archived?: boolean };
export type CustomExerciseCreated = {
  id: string; name: string; muscle: string; equipment: string; loadStepKg: number; trackingMode?: TrackingMode;
  loadModel: LoadModel; movementPattern: string; archived: boolean; createdAt: string;
  secondaryMuscles?: string[]; category?: ExerciseCategory; weightBasis?: WeightBasis;
};
export type Preferences = { unit: Unit; theme: Theme; restSeconds?: number; restAlerts: boolean; trackRir?: boolean };
export type Account = { id: string; displayName: string };

export type SetPrescription = {
  repMin: number | null; repMax: number | null; targetRpe: number | null; restSeconds: number | null; tempo: string | null;
  loadText: string | null; notes: string | null; repsText: string | null; restText: string | null;
  rir: string | null; warmup: boolean; repsSource: Provenance; rpeSource: Provenance; restSource: Provenance; resistanceMode?: ResistanceMode; sourcePage?: number | null;
};
export type TemplateExercise = { repeatRole?: string | null; id: string; exerciseId: string | null; sourceName: string; name: string; note: string; position: number; sets: SetPrescription[]; sequenceGroup: string; substitutions: string[]; loadModel?: LoadModel; sourcePage?: number | null; slotKey?: string | null; canRestore?: boolean; isModified?: boolean; restSeconds?: number | null; demoUrl?: string | null; demoLinks?: Record<string, string> | null };
export type Template = { repeatGroup?: string | null; id: string; programId: string | null; name: string; focus: string; note: string; week: number; position: number; revision: number; exercises: TemplateExercise[]; block: string; phase: string; phaseWeek: number; isRestDay: boolean; sourcePage?: number | null; phaseId?: string | null; canRestore?: boolean; isLegacyBaseline?: boolean; active?: boolean; activeCompletedAt?: string | null };
export type ProgramDayStatus = 'pending' | 'completed' | 'skipped' | 'rest_passed';
/** sessionId names the finished workout behind a completed day, when the server can still find it. */
export type ProgramProgressDay = { templateId: string; status: ProgramDayStatus; isRestDay: boolean; position: number; sessionId?: string | null };
export type ProgramProgress = { runId: string; currentWeek: number; currentAttempt: number; passedDays: number; totalDays: number; days: ProgramProgressDay[] };
export type ProgramDayActionInput = { revision: number; runId: string; week: number; attempt: number; idempotencyId: string };
export type ProgramWeekResetInput = ProgramDayActionInput & { confirmation: string };
export type ProgramDay = { id: string; name: string; focus: string; block: string; phase: string; week: number; phaseWeek: number; position: number; isRestDay: boolean; exerciseCount: number; sourcePage?: number | null; progressStatus?: ProgramDayStatus | null };
export type ProgramPhase = { id: string; name: string; block: string; weekFrom: number; weekTo: number; durationWeeks: number; completedWorkouts: number; totalWorkouts: number; complete: boolean; currentWeek?: number; skippedWorkouts?: number; sourcePageFrom?: number | null; sourcePageTo?: number | null };
export type ProgramSummary = { id: string; name: string; weeks: number; active: boolean; revision: number; sourceImportId: string | null; days: ProgramDay[]; completedTemplateIds: string[]; nextTemplateId: string | null; lifecycleStatus?: 'standby' | 'active' | 'completed'; completedAt?: string | null; skippedTemplateIds?: string[]; phases?: ProgramPhase[]; progress?: ProgramProgress | null };
export type Program = ProgramSummary & {
  workouts: Template[];
  /** Whether a changed day must state an effort for each working set, as programs built by hand do. */
  effortRequired?: boolean;
};
/// One exercise as the program editor saves it; the same fields a single-day save sends.
export type ProgramEditExercise = {
  exerciseId: string | null; sourceName: string; note: string | null; sets: SetPrescription[]; sequenceGroup: string | null;
  substitutions: string[]; sourcePage: number | null; slotKey: string | null; restSeconds: number | null; demoUrl: string | null;
  demoLinks: Record<string, string> | null; repeatRole?: string | null;
};
/// A day of an edited program. An id that names a day of the program keeps that day; null makes a new one.
export type ProgramEditDay = {
  id: string | null; week: number; name: string; focus: string | null; note: string | null; exercises: ProgramEditExercise[];
  block: string | null; phase: string | null; phaseWeek: number; isRestDay: boolean; sourcePage: number | null;
  repeatGroup?: string | null;
};
export type ProgramEditInput = { name: string; revision: number; days: ProgramEditDay[]; idempotencyId: string };

export type SetProgressionSuggestion = { suggestedLoadKg: number | null; suggestedReps: number; reason: string; sourceSessionId: string | null; sourceDate: string | null; progressionMode: string; nutritionContextRevision: number | null; isBodyweightAdjustment: boolean; suggestedSystemLoadKg: number | null; resistanceMode: ResistanceMode; previousLoadKg?: number | null; previousReps?: number | null;
  previousSystemLoadKg?: number | null; previousRir?: string | null; previousRpe?: number | null;
  /** The weights at the ends and middle of a printed %1RM band; absent for any other set. */
  percentBand?: PercentBandLoads | null };
export type PercentBandLoads = { lowerKg: number; middleKg: number; upperKg: number };
export type LoggedSet = { id: string; position: number; weightKg: number | null; reps: number | null; durationSeconds?: number | null; rpe: number | null; done: boolean; warmup: boolean; workingSetOrdinal?: number | null; resistanceMode?: ResistanceMode; systemLoadKg?: number | null; suggestion?: SetProgressionSuggestion | null; isPr?: boolean; estimated1RmKg?: number | null; rir?: string | null; prKind?: 'e1rm' | 'reps' | 'both' | null; prReps?: number | null };
/// What the server suggested for this exercise when the workout started, and why. Every figure
/// is optional: a first session has nothing to go on, and that is shown rather than filled in.
export type Progression = { suggestedKg: number | null; targetReps: number; reason: string; lastE1rmKg: number | null; trendE1rmKg: number | null; stepKg: number; mode?: string; progressionMode?: string; nutritionContextRevision?: number | null };
export type BodyWeightSnapshot = { scaleWeightKg: number | null; scaleDate: string | null; trendWeightKg: number | null; trendDate: string | null; referenceKg: number; referenceSource: string; referenceDate: string | null; calculationVersion: string; nutritionRevision: number | null; capturedAt: string };
export type NutritionTrainingContext = { subject: string; revision: number; timeZone: string; effectiveGoal: string; phaseComplete: boolean; targetRatePercent: number | null; observedLossRatePercent: number | null; observedWindowDays: number | null; scaleWeightKg: number | null; scaleWeightDate: string | null; trendWeightKg: number | null; trendWeightDate: string | null; retrievedAt?: string; confirmed: boolean; cached?: boolean; error?: string | null };
export type PreviousRepRecord = { loadModel: LoadModel; resistanceMode: ResistanceMode; loadKg: number | null; reps: number };
export type SessionExercise = { id: string; exerciseId: string | null; name: string; trackingMode?: TrackingMode; weightBasis?: WeightBasis; position: number; note: string; prescription: SetPrescription[]; sets: LoggedSet[]; sequenceGroup: string; substitutions: string[]; progression: Progression | null; loadModel?: LoadModel; sourceTemplateExerciseId?: string | null; sourceSlotKey?: string | null; sourcePhaseId?: string | null; swapGroupKey?: string | null; isReplacement?: boolean; originalExerciseId?: string | null; originalName?: string; sourcePage?: number | null; canRestore?: boolean; restSeconds?: number | null; isPr?: boolean; prE1rmKg?: number | null; demoUrl?: string | null; previousBestE1rmKg?: number | null; prKind?: 'e1rm' | 'reps' | 'both' | null; prReps?: number | null; previousRepRecords?: PreviousRepRecord[] | null; loadStepKg?: number | null; availableLoadsKg?: number[] | null; startNote?: string | null };
export type RestStatus = 'idle' | 'running' | 'paused' | 'elapsed';
export type RestAction = 'start' | 'extend' | 'shorten' | 'skip' | 'pause' | 'resume';
export type RestMutationInput = {
  revision: number;
  mutationId?: string;
  action: RestAction;
  seconds?: number | null;
  generation?: string | null;
  originDeviceId?: string | null;
  occurredAt?: string | null;
  expectedGeneration?: string | null;
};
export type SessionRest = {
  generation: string | null;
  status: RestStatus;
  deadlineUtc: string | null;
  pausedRemainingMs: number | null;
  durationMs: number | null;
  originDeviceId: string | null;
};
export type Session = { programUpdates?: import('./lib/finishPlanContract').FinishPlanEdit[] | null; restoreIncludesRemovedExercises?: boolean; id: string; templateId: string | null; programId: string | null; name: string; note: string; active: boolean; startedAt: string; finishedAt: string | null; pausedAt?: string | null; pausedSeconds?: number; revision: number; exercises: SessionExercise[]; volumeKg: number | null; completedSets: number; warmupSets: number; bodyWeight?: BodyWeightSnapshot | null; nutritionContext?: NutritionTrainingContext | null; systemVolumeKg?: number | null; prCount?: number; rest?: SessionRest | null; activeExerciseId?: string | null; activeExerciseUpdatedAt?: string | null; manual?: boolean };
export type WatchDevice = { id: string; deviceId: string; deviceName: string; createdAt: string; expiresAt: string };
export type RecentExerciseSession = Pick<Session, 'id' | 'name' | 'startedAt' | 'finishedAt'> & {
  /** techniques: each set position's technique (null for straight sets); absent from older servers. */
  exercises: (Pick<SessionExercise, 'id' | 'exerciseId' | 'sets'> & { techniques?: Array<string | null> })[];
};
export type HistoryPage = { total: number; page: number; size: number; sessions: Session[] };
export type HistorySummaryPage = { total: number | null; sessions: Session[]; nextBeforeAt: string | null; nextBeforeId: string | null; summaryOnly: boolean };
export type AppResource = 'catalog' | 'programs' | 'templates';
export type NextWorkoutSummary = Pick<ProgramDay, 'id' | 'name' | 'focus' | 'week' | 'position' | 'exerciseCount'>;
export type ShellBootstrap = Pick<Bootstrap, 'account' | 'preferences' | 'activeWorkout' | 'activeProgram' | 'imports' | 'resourceVersions' | 'gym'> & {
  workoutHero?: WorkoutHeroSummary;
  nextWorkout: NextWorkoutSummary | null; navigationCounts: { programs: number; templates: number };
};
export type ProgressExercise = {
  exerciseId: string | null; exercise: string; sessions: number; heaviestKg: number | null; heaviestReps: number | null; volumeKg: number | null;
  estimatedMaxKg: number | null; lastEstimatedMaxKg: number | null; externalLoadPrKg: number | null; addedLoadPrKg: number | null;
  assistanceReductionPrKg: number | null; systemLoadPrKg: number | null; repPr: number | null; estimatedSystemLoadMaxKg: number | null;
  relativeStrength: number | null;
};
export type ProgressSummary = { sessions: number; exercises: ProgressExercise[]; totalVolumeKg?: number | null; workingSets?: number; trainingMinutes?: number; weekSessions?: number; weekVolumeKg?: number | null; weekWorkingSets?: number };
export type MuscleBalanceRange = '1w' | '1m' | '3m';
export type MuscleBalanceRow = {
  muscle: string;
  sets: number;
  primarySets: number;
  secondarySets: number;
  sessions: number;
  lastTrainedDate: string | null;
  contributions?: { exerciseId: string | null; name: string; sets: number }[];
};
export type MuscleBalanceView = {
  range: MuscleBalanceRange;
  from: string;
  to: string;
  weeks: number;
  sessions: number;
  totalSets: number;
  muscles: MuscleBalanceRow[];
  unattributedSets: number;
  unattributedExamples: string[];
};
export type WorkoutActivityItem = { id: string; name: string; status: 'completed' | 'in_progress'; date: string; workingSets?: number | null; trainingMinutes?: number | null };
export type ExerciseMetricPoint = { date: string; sessionId: string; sessionName: string; estimated1RmKg: number | null; loadKg: number | null; volumeKg: number | null; reps: number | null; partial: boolean; /** Reserve of the set the load and reps belong to: "2", "5+", or null when none was recorded. */ rir?: string | null };
/// The heaviest load lifted for at least `reps` reps, with the reps and reserve of the set that did it.
export type RepMaxRecord = { reps: number; loadKg: number; actualReps: number; rir: string | null; date: string };
export type ExerciseHistorySet = { id: string; weightKg: number | null; reps: number | null; durationSeconds: number | null; rpe: number | null; rir: string | null; warmup: boolean; resistanceMode: ResistanceMode };
export type ExerciseHistoryRow = { sessionId: string; sessionName: string; date: string; setCount: number; volumeKg: number | null; partial: boolean; finishedAt: string | null; programName?: string | null; sets?: ExerciseHistorySet[] };
export type ExerciseHistoryPage = { rows: ExerciseHistoryRow[]; page: number; size: number; totalRows: number; years?: number[] };
export type ExerciseHistoryClear = { clearedAt: string; removedSets: number; affectedWorkouts: number };
export type ExerciseInsight = { id: string; name: string; muscle: string; equipment: string; loadModel: LoadModel; loadStepKg: number; isCustom: boolean; archived: boolean; sessions: number; setCount: number; clearableSetCount: number; estimated1RmKg: number | null; estimated1RmDate: string | null; heaviestKg: number | null; heaviestReps: number | null; heaviestDate: string | null; largestSetVolumeKg: number | null; largestSetVolumeDate: string | null; largestSessionVolumeKg: number | null; largestSessionVolumeDate: string | null; repPr: number | null; repPrDate: string | null; lastPerformedDate: string | null; partialVolume: boolean; points: ExerciseMetricPoint[]; history: ExerciseHistoryRow[]; page: number; size: number; totalHistoryRows: number; externalLoadPrKg?: number | null; addedLoadPrKg?: number | null; assistanceReductionPrKg?: number | null; systemLoadPrKg?: number | null; historyClears?: ExerciseHistoryClear[]; category?: ExerciseCategory; weightBasis?: WeightBasis; trackingMode?: TrackingMode; secondaryMuscles?: string[]; repMaxes?: RepMaxRecord[]; pointsTotal?: number | null };
export type ExerciseClearPreview = { exerciseId: string; name: string; affectedWorkouts: number; affectedSets: number; hasActiveWorkout: boolean; canClear: boolean; activeWorkoutName?: string | null; historyRevision?: number };

export type ImportSourceReference =
  | { kind: 'pdfPage'; page: number }
  | { kind: 'sheetCell'; sheet: string; cell: string }
  | { kind: 'text'; text: string }
  | { kind: 'none' };
/// An answer the assistant offered for a flagged detail: a library movement on an exercise, reps or effort on a set.
export type ImportOption = { label: string; exerciseName?: string | null; exerciseId?: string | null; repMin?: number | null; repMax?: number | null; targetRpe?: number | null };
export type ImportUncertainty = { flag: boolean; reason?: string | null; options?: ImportOption[] | null };
export type DraftSet = {
  repMin: number | null; repMax: number | null; targetRpe: number | null; restSeconds: number | null; tempo: string | null; loadText: string | null; notes: string | null;
  repsSource: Provenance; rpeSource: Provenance; restSource: Provenance; repsText: string | null; restText: string | null;
  rir: string | null; warmup: boolean; sourcePage?: number | null; sourceReference?: ImportSourceReference | null; uncertainty?: ImportUncertainty | null;
  /** Kept from a saved program so a day saved back does not lose it; imports leave it out. */
  resistanceMode?: ResistanceMode;
};
export type DraftExercise = { repeatRole?: string | null; lineId: string; sourceName: string; exerciseId: string | null; notes: string | null; sets: DraftSet[]; sequenceGroup: string; substitutions: string[]; sourcePage?: number | null; sourceReference?: ImportSourceReference | null; uncertainty?: ImportUncertainty | null; slotKey?: string | null; restSeconds?: number | null; demoUrl?: string | null; demoLinks?: Record<string, string> | null; movementKey?: string | null;
  /** A saved exercise's own wording where the editor shows the library's name for it. */
  writtenAs?: { name: string; shown: string; exerciseId: string | null } };
export type DraftWorkout = { repeatUncertain?: boolean; repeatGroup?: string | null; lineId: string; week: number; name: string; focus: string | null; notes: string | null; exercises: DraftExercise[]; block: string | null; phase: string | null; phaseWeek: number; isRestDay: boolean; sourcePage?: number | null; sourceReference?: ImportSourceReference | null; blockId?: string | null; weekId?: string | null };
/// sourceWeekDays is the longest week the source confirms (10 for a ten-day cycle); set by the server.
export type ImportAlternativeMember = { id: string; name: string; dayCount: number; dayLineIds?: string[] | null; uncertainty?: ImportUncertainty | null };
export type ImportDraft = { programName: string; workouts: DraftWorkout[]; sourceWeekDays?: number | null;
  alternativeGroups?: { id: string; members: ImportAlternativeMember[] }[] | null;
  alternativeUncertainties?: { name: string; uncertainty: ImportUncertainty }[] | null;
  /// Contradictions in the source the lifter chose to keep as written (a review issue's `keepKey`).
  keptIssues?: string[] | null };
/// Custom program drafts use the same editable workout document as import review, with stable
/// structural IDs where the editor has assigned them.
export type ProgramEditorDocument = ImportDraft;
export type ImportView = {
  id: string; status: 'pending' | 'ready' | 'accepted' | 'discarded';
  fileName: string; pages: number; error: string; created: string; model: string; stage: 'select' | 'done'; unresolvedCount: number;
  draft: ImportDraft | null; unresolved: { lineId: string; sourceName: string; slotKey?: string | null; block?: string | null; occurrences?: number }[]; acceptable: boolean; programId: string | null;
  reviewIssues?: { code: string; message: string; severity: string; sourcePage?: number | null; workoutLineId?: string | null; exerciseLineId?: string | null; setIndex?: number | null; targetField?: string | null; keepKey?: string | null }[]; alternatives?: { id: string; name: string; dayCount: number; kind?: 'program' | 'week'; description?: string | null; uncertainty?: ImportUncertainty | null }[]; selectedAlternativeId?: string | null;
  revision: number; canRestoreDraft?: boolean; restorableExerciseLineIds?: string[];
};
export type WorkoutHeroSummary = {
  templateId: string | null; sessionId: string | null; sessionRevision: number | null;
  completedStandaloneName: string | null; workingSets: number | null; muscles: { muscle: string; sets: number }[];
};
export type Bootstrap = {
  workoutHero?: WorkoutHeroSummary;
  account: Account; preferences: Preferences; exercises: Exercise[]; templates: Template[];
  /** Null before the account's first gym exists; nothing is missing then. */
  gym?: GymLaunch | null;
  programs: ProgramSummary[]; activeProgram: ProgramSummary | null; activeWorkout: Session | null;
  imports: ImportView[]; history: HistoryPage; progress?: ProgressSummary;
  nextWorkout?: NextWorkoutSummary | null;
  navigationCounts?: { programs: number; templates: number };
  resources?: Partial<Record<AppResource, boolean>>;
  loadedResources?: Partial<Record<AppResource, boolean>>;
  resourceVersions?: Record<AppResource, string> & { history?: string };
  historyDeferred?: boolean;
};

/// What the shell reports about the connection to the server. Nothing about workout data is
/// stored on the device, so these states are the whole truth about whether work is safe.
export type SaveState = 'connecting' | 'idle' | 'saving' | 'saved' | 'failed' | 'signed-out' | 'offline';

export type SubstitutionScope = 'slot' | 'phase';
export type SubstitutionAffectedSlot = { templateId: string; templateExerciseId: string; slotKey: string; week: number; workoutName: string };
export type TemplateSubstitutionResult = { template: Template; scope: SubstitutionScope; affectedSlots: SubstitutionAffectedSlot[] };
