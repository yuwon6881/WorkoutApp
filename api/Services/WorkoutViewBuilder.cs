using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public static class WorkoutViewBuilder
{
    public static async Task<Dictionary<Guid, SessionView>> BuildViews(
        AppDb db,
        IReadOnlyList<WorkoutSession> sessions,
        IReadOnlyList<SessionExercise> exercises,
        IReadOnlyList<CompletedSet> sets,
        CancellationToken ct)
    {
        if (sessions.Count == 0) return [];

        var exercisesBySession = exercises.GroupBy(e => e.SessionId).ToDictionary(g => g.Key, g => g.ToList());
        var setsByExercise = sets.GroupBy(s => s.SessionExerciseId).ToDictionary(g => g.Key, g => g.ToList());

        var (exercisePrs, setPrs, sessionPrCounts, bests, repBests) = await WorkoutPrReadService.Get(db, sessions, ct);
        var (trackingModes, weightBases) = await ReadExerciseMetadata(db, exercises, ct);

        return sessions.ToDictionary(session => session.Id, session => BuildView(session,
            exercisesBySession.GetValueOrDefault(session.Id) ?? [], setsByExercise, exercisePrs, setPrs,
            sessionPrCounts.GetValueOrDefault(session.Id, 0), session.Active ? bests : null,
            session.Active ? repBests : null, trackingModes, weightBases));
    }

    private static async Task<(Dictionary<Guid, string> TrackingModes, Dictionary<Guid, string> WeightBases)> ReadExerciseMetadata(
        AppDb db, IReadOnlyList<SessionExercise> exercises, CancellationToken ct)
    {
        var wanted = exercises.Where(e => e.ExerciseId != null).Select(e => e.ExerciseId!.Value).Distinct().ToList();
        var trackingModes = new Dictionary<Guid, string>();
        var weightBases = new Dictionary<Guid, string>();
        if (wanted.Count == 0) return (trackingModes, weightBases);

        var shared = await CatalogMetadata.Read(db, ct);
        var missing = new List<Guid>();
        foreach (var id in wanted)
        {
            if (shared.TryGetValue(id, out var seed))
            {
                if (seed.TrackingMode == TrackingModes.Duration) trackingModes[id] = TrackingModes.Duration;
                weightBases[id] = seed.WeightBasis;
            }
            else
                missing.Add(id);
        }
        if (missing.Count > 0)
        {
            var custom = await db.CustomExercises.AsNoTracking().Where(x => missing.Contains(x.Id))
                .Select(x => new { x.Id, x.TrackingMode, x.WeightBasis }).ToListAsync(ct);
            foreach (var row in custom)
            {
                if (row.TrackingMode == TrackingModes.Duration) trackingModes[row.Id] = TrackingModes.Duration;
                weightBases[row.Id] = row.WeightBasis;
            }
        }
        return (trackingModes, weightBases);
    }

    public static async Task<WorkoutRecords> ComputePrs(
        AppDb db,
        IReadOnlyList<WorkoutSession> requestedSessions,
        CancellationToken ct, WorkoutPrBaseline? baseline = null)
    {
        var exercisePrs = new Dictionary<Guid, WorkoutExerciseRecord>();
        var setPrs = new Dictionary<Guid, WorkoutSetRecord>();
        var sessionPrCounts = new Dictionary<Guid, int>();

        var user = db.CurrentUser;
        var runningBest = baseline?.Strength.ToDictionary(x => (x.ExerciseId, x.Name), x => x.Value) ?? new Dictionary<(Guid, string), double>();
        var emptyRepBests = WorkoutRepPrBuilder.Build([]);
        if (user == null || requestedSessions.Count == 0)
            return new(exercisePrs, setPrs, sessionPrCounts, runningBest, emptyRepBests);

        var requestedIds = requestedSessions.Select(x => x.Id).ToList();
        var useBatch = baseline != null;
        var allDoneSets = await (from s in db.Sets.AsNoTracking()
                                 join e in db.SessionExercises.AsNoTracking() on s.SessionExerciseId equals e.Id
                                 join w in db.Workouts.AsNoTracking() on e.SessionId equals w.Id
                                 where w.UserId == user && w.FinishedAt != null && s.Done && !s.Warmup
                                     && (!useBatch || requestedIds.Contains(w.Id))
                                 select new
                                 {
                                     SessionId = w.Id,
                                     w.FinishedAt,
                                     w.StartedAt,
                                     ExerciseId = e.ExerciseId,
                                     e.NameSnapshot,
                                     e.LoadModel,
                                     s.ResistanceMode,
                                     SessionExerciseId = e.Id,
                                     ExercisePosition = e.Position,
                                     SetId = s.Id,
                                     s.Position,
                                     s.WeightKg,
                                     s.SystemLoadKg,
                                     s.Reps,
                                     s.DurationSeconds,
                                     s.Rpe, s.Rir
                                 }).ToListAsync(ct);
        // Records are straight-set strength. A technique set (partials, myo-reps, drop sets) keeps
        // its place in history but can neither set a record nor raise the bar a later set must beat.
        var prescriptions = await (from e in db.SessionExercises.AsNoTracking()
                                   join w in db.Workouts.AsNoTracking() on e.SessionId equals w.Id
                                   where w.UserId == user && w.FinishedAt != null && (!useBatch || requestedIds.Contains(w.Id))
                                   select new { e.Id, e.PrescriptionJson }).ToListAsync(ct);
        var techniques = prescriptions.ToDictionary(x => x.Id, x => SetTechniques.ByPosition(x.PrescriptionJson));
        allDoneSets = allDoneSets.Where(x => SetTechniques.IsStrengthEvidence(
            techniques.GetValueOrDefault(x.SessionExerciseId) ?? [], x.Position)).ToList();

        var repBests = WorkoutRepPrBuilder.Build(allDoneSets.Select(x => new WorkoutRepExposure(
            x.SessionId, x.FinishedAt!.Value, x.StartedAt, PrKey(x.ExerciseId, x.NameSnapshot), x.SessionExerciseId,
            x.SetId, x.Position, x.LoadModel, x.ResistanceMode, x.WeightKg, x.Reps, x.ExercisePosition,
            ResistanceVariant.LoadIsHelp(x.LoadModel, x.ResistanceMode, x.NameSnapshot), x.DurationSeconds)), baseline?.Reps);
        var sessionsChronological = allDoneSets
            .GroupBy(x => new { x.SessionId, x.FinishedAt, x.StartedAt })
            .OrderBy(g => g.Key.FinishedAt)
            .ThenBy(g => g.Key.StartedAt)
            .ThenBy(g => g.Key.SessionId)
            .ToList();

        foreach (var sessionGroup in sessionsChronological)
        {
            var sId = sessionGroup.Key.SessionId;
            var exerciseGroups = sessionGroup.OrderBy(x => x.ExercisePosition).ThenBy(x => x.Position).ThenBy(x => x.SetId)
                .GroupBy(x => StrengthKey(x.ExerciseId, x.NameSnapshot, x.LoadModel));
            foreach (var exGroup in exerciseGroups)
            {
                var key = exGroup.Key;
                runningBest.TryGetValue(key, out var previousBest);
                var hadPrevious = runningBest.ContainsKey(key);

                double sessionMax = 0;
                Guid? bestSetId = null;
                var setEstimates = new Dictionary<Guid, double>();

                foreach (var s in exGroup)
                {
                    // More help from a machine is not more strength, so help entered as a weight estimates
                    // nothing, and neither does a hold.
                    var load = s.DurationSeconds is not null
                        || s.LoadModel == LoadModels.External && ResistanceVariant.LoadIsHelp(s.LoadModel, s.ResistanceMode, s.NameSnapshot)
                        ? null : LoadModels.ComparableLoad(s.LoadModel, s.WeightKg, s.SystemLoadKg);
                    var estimate = Progression.PrEstimate1Rm(load, s.Reps, s.Rpe, s.Rir);
                    if (estimate is { } eVal)
                    {
                        setEstimates[s.SetId] = eVal;
                        if (bestSetId is null || eVal > sessionMax + Progression.RecordToleranceKg)
                        {
                            sessionMax = eVal;
                            bestSetId = s.SetId;
                        }
                    }
                }

                var isE1rmPr = false;
                if (sessionMax > 0)
                {
                    if (hadPrevious && sessionMax > previousBest + Progression.RecordToleranceKg)
                    {
                        isE1rmPr = true;
                        runningBest[key] = sessionMax;
                    }
                    else if (!hadPrevious)
                    {
                        runningBest[key] = sessionMax;
                    }
                }

                foreach (var block in exGroup.GroupBy(x => x.SessionExerciseId))
                {
                    var blockE1rmPr = isE1rmPr && block.Any(x => x.SetId == bestSetId);
                    var (blockLoadPr, repPrKind, maxPrReps) = repBests.Exercises.GetValueOrDefault(block.Key);
                    var blockMax = block.Max(x => setEstimates.GetValueOrDefault(x.SetId));
                    var kind = Kind(blockE1rmPr, repPrKind);
                    exercisePrs[block.Key] = new(blockE1rmPr || blockLoadPr, blockE1rmPr ? blockMax : null, kind, maxPrReps);
                }

                foreach (var s in exGroup)
                {
                    var setE1rm = setEstimates.GetValueOrDefault(s.SetId);
                    var isSetE1rm = isE1rmPr && bestSetId == s.SetId;
                    var held = repBests.Sets.GetValueOrDefault(s.SetId);
                    setPrs[s.SetId] = new(isSetE1rm || held.IsPr, setE1rm > 0 ? setE1rm : null, Kind(isSetE1rm, held.Kind), held.Reps,
                        held.Heaviest, held.Longest);
                }
            }
            // An exercise counts once, whichever of its rows or kinds of record earned it.
            sessionPrCounts[sId] = sessionGroup.Where(x => setPrs[x.SetId].IsPr)
                .Select(x => PrKey(x.ExerciseId, x.NameSnapshot)).Distinct().Count();
        }

        return new(exercisePrs, setPrs, sessionPrCounts, runningBest, repBests);
    }

    private static string? Kind(bool strength, string? reps) => strength ? reps is null ? "e1rm" : "both" : reps;

    /// One exercise is its library id, as progression reads it, so a renamed exercise keeps its records.
    /// Only an exercise that never matched the library is known by the name it was logged under.
    public static (Guid, string) PrKey(Guid? exerciseId, string nameSnapshot)
        => exerciseId is { } id ? (id, "") : (Guid.Empty, CatalogService.Normalize(nameSnapshot));

    // A corrected catalog model must establish a fresh strength baseline: kilograms entered
    // as assistance or added load cannot be compared with kilograms of total resistance.
    private static (Guid, string) StrengthKey(Guid? exerciseId, string name, string loadModel)
    {
        var (id, unmatched) = PrKey(exerciseId, name);
        return (id, $"{loadModel}:{unmatched}");
    }

    public static SessionView BuildView(
        WorkoutSession session,
        IReadOnlyList<SessionExercise> exercises,
        IReadOnlyDictionary<Guid, List<CompletedSet>> setsByExercise,
        IReadOnlyDictionary<Guid, WorkoutExerciseRecord> exercisePrs,
        IReadOnlyDictionary<Guid, WorkoutSetRecord> setPrs,
        int sessionPrCount = 0,
        IReadOnlyDictionary<(Guid, string), double>? previousBests = null,
        WorkoutRepPrResult? previousRecords = null,
        IReadOnlyDictionary<Guid, string>? trackingModes = null,
        IReadOnlyDictionary<Guid, string>? weightBases = null)
    {
        var sets = exercises.SelectMany(e => setsByExercise.GetValueOrDefault(e.Id) ?? []).ToList();
        var done = sets.Where(s => s.Done).ToList();
        var workingDone = done.Where(s => !s.Warmup).ToList();
        var warmupDone = done.Where(s => s.Warmup).ToList();
        var volume = WorkoutAccounting.Volume(exercises, sets);
        // A removed exercise leaves its id behind; a focus nobody can show would keep waking devices.
        var focused = session.Active && session.ActiveExerciseId is { } focusId && exercises.Any(e => e.Id == focusId);
        var bodyWeight = ReadOptional<BodyWeightSnapshot>(session.BodyWeightSnapshotJson);
        var context = ReadOptional<NutritionTrainingContext>(session.NutritionContextJson);
        var restStatus = session.RestStatus switch
        {
            WorkoutRestStatus.Running when session.RestDeadlineUtc <= DateTime.UtcNow => WorkoutRestStatus.Elapsed,
            var status when !string.IsNullOrWhiteSpace(status) => status,
            _ => WorkoutRestStatus.Idle
        };
        var restView = new SessionRestView(
            session.RestGeneration,
            restStatus,
            session.RestDeadlineUtc,
            session.RestPausedRemainingMs,
            session.RestDurationMs,
            session.RestOriginDeviceId);
        return new SessionView(session.Id, session.TemplateId, session.ProgramId, session.Name, session.Note, session.Active,
            session.StartedAt, session.FinishedAt, session.Revision,
            exercises.Select(e =>
            {
                var exerciseSets = setsByExercise.GetValueOrDefault(e.Id) ?? [];
                var canRestore = session.Active && WorkoutService.CanRestore(e, exerciseSets);
                var (isExPr, prE1rmKg, exPrKind, exPrReps) = exercisePrs.GetValueOrDefault(e.Id);
                var key = PrKey(e.ExerciseId, e.NameSnapshot);
                return new SessionExerciseView(e.Id, e.ExerciseId, e.NameSnapshot, e.Position, e.Note,
                    CarryTargetUnits.Prescriptions(LoadBasis.ApplyPrescriptions(Json.Read<List<SetPrescription>>(e.PrescriptionJson), e.Note), e.NameSnapshot, e.Note),
                    exerciseSets.Select(s =>
                    {
                        var record = setPrs.GetValueOrDefault(s.Id);
                        return new SetView(s.Id, s.Position, s.WeightKg, s.Reps, s.Rpe, s.Done, s.Warmup,
                            s.WorkingSetOrdinal, s.ResistanceMode, s.SystemLoadKg, ReadOptional<SetProgressionSuggestion>(s.SuggestionJson),
                            record.IsPr, record.Estimated1RmKg, s.Rir, record.PrKind, record.PrReps, s.DurationSeconds,
                            record.PrHeaviest, record.PrLongest);
                    }).ToList(),
                    e.SequenceGroup, Json.Read<List<string>>(e.SubstitutionsJson),
                    ReadOptional<ProgressionView>(e.ProgressionJson), e.LoadModel, e.SourceTemplateExerciseId, e.SourceSlotKey, e.SourcePhaseId,
                    e.SwapGroupKey, e.IsReplacement, e.OriginalExerciseId, e.OriginalNameSnapshot, e.SourcePage, canRestore, e.RestSeconds,
                    e.DemoUrl is { Length: > 0 } demoUrl ? demoUrl : null,
                    isExPr, prE1rmKg,
                    previousBests != null && !(e.LoadModel == LoadModels.External && ResistanceVariant.LoadIsHelp(e.LoadModel, ResistanceModes.External, e.NameSnapshot))
                        && previousBests.TryGetValue(StrengthKey(e.ExerciseId, e.NameSnapshot, e.LoadModel), out var previousBest) ? previousBest : null,
                    exPrKind, exPrReps,
                    previousRecords?.PreviousByExercise.GetValueOrDefault(key), previousRecords?.HoldsByExercise.GetValueOrDefault(key),
                    e.ExerciseId is { } trackedId && trackingModes?.GetValueOrDefault(trackedId) is { } mode ? mode : TrackingModes.Reps,
                    e.ExerciseId is { } weightedId ? weightBases?.GetValueOrDefault(weightedId) ?? WeightBases.Total : WeightBases.Total,
                    StartNote: session.Active ? StartNoteOf(e) : null);
            }).ToList(),
            volume.External,
            workingDone.Count, warmupDone.Count, bodyWeight, context,
            volume.System, session.PausedAt, session.PausedSeconds,
            sessionPrCount, restView, !string.IsNullOrEmpty(session.StartPlanJson),
            ReadOptional<List<FinishPlanEditView>>(session.ProgramUpdatesJson ?? ""),
            focused ? session.ActiveExerciseId : null,
            focused ? session.ActiveExerciseUpdatedAt : null,
            SessionStartPlan.IsManual(session),
            PlanChanged: session.Active && session.ProgramId is not null
                ? exercises.Any(e => WorkoutService.PlanChangedSinceStart(e, setsByExercise.GetValueOrDefault(e.Id) ?? [])) : null);
    }

    private static string? StartNoteOf(SessionExercise exercise)
        => ReadOptional<SessionExerciseBaseline>(exercise.BaselineJson)?.Note;

    private static T? ReadOptional<T>(string json) where T : class
        => string.IsNullOrWhiteSpace(json) ? null : Json.Read<T>(json);
}
