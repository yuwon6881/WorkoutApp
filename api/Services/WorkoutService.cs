using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public record SetInput(double? WeightKg, int? Reps, double? Rpe, bool Done, bool Warmup = false,
    string? ResistanceMode = null, Guid? Id = null, string? Rir = null, int? DurationSeconds = null);
public record PreviousRepRecord(string LoadModel, string ResistanceMode, double? LoadKg, int Reps);
public record PreviousHoldRecord(string LoadModel, string ResistanceMode, double? LoadKg, int Seconds);
public record SessionExerciseInput(Guid? ExerciseId, string NameSnapshot, string? Note, List<SetPrescription> Prescription, List<SetInput> Sets,
    string? SequenceGroup = null, List<string>? Substitutions = null, string? LoadModel = null, Guid? Id = null,
    Guid? SourceTemplateExerciseId = null, Guid? SourceSlotKey = null, Guid? SourcePhaseId = null, int? SourcePage = null,
    int? RestSeconds = null);
public record SessionInput(string? Note, List<SessionExerciseInput> Exercises, int? Revision, Guid? IdempotencyId,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] WorkoutRestMutationInput? Rest = null);
public record SetView(Guid Id, int Position, double? WeightKg, int? Reps, double? Rpe, bool Done, bool Warmup = false,
    int? WorkingSetOrdinal = null, string ResistanceMode = ResistanceModes.External, double? SystemLoadKg = null,
    SetProgressionSuggestion? Suggestion = null, bool IsPr = false, double? Estimated1RmKg = null, string? Rir = null,
    // PrKind is "e1rm", "reps" or "both". The heaviest weight and the longest hold are marked beside it, so an
    // installed app that predates them still reads the kinds it knows.
    string? PrKind = null, int? PrReps = null, int? DurationSeconds = null, bool PrHeaviest = false, bool PrLongest = false);
public record SessionExerciseView(Guid Id, Guid? ExerciseId, string Name, int Position, string Note, List<SetPrescription> Prescription, List<SetView> Sets,
    string SequenceGroup = "", List<string>? Substitutions = null, ProgressionView? Progression = null,
    string LoadModel = LoadModels.External, Guid? SourceTemplateExerciseId = null, Guid? SourceSlotKey = null, Guid? SourcePhaseId = null,
    Guid? SwapGroupKey = null, bool IsReplacement = false, Guid? OriginalExerciseId = null, string OriginalName = "", int? SourcePage = null,
    bool CanRestore = false, int? RestSeconds = null, string? DemoUrl = null, bool IsPr = false, double? PrE1rmKg = null,
    double? PreviousBestE1rmKg = null, string? PrKind = null, int? PrReps = null,
    IReadOnlyList<PreviousRepRecord>? PreviousRepRecords = null, IReadOnlyList<PreviousHoldRecord>? PreviousHoldRecords = null,
    string TrackingMode = TrackingModes.Reps, string WeightBasis = WeightBases.Total,
    double? LoadStepKg = null, IReadOnlyList<double>? AvailableLoadsKg = null,
    // The note this exercise started the workout with, so a changed note can go back to it. Active sessions only.
    string? StartNote = null);
public sealed record SessionRestView(
    string? Generation,
    string Status,
    DateTime? DeadlineUtc,
    long? PausedRemainingMs,
    long? DurationMs,
    string? OriginDeviceId);

public record SessionView(Guid Id, Guid? TemplateId, Guid? ProgramId, string Name, string Note, bool Active, DateTime StartedAt, DateTime? FinishedAt, int Revision,
    List<SessionExerciseView> Exercises, double? VolumeKg, int CompletedSets, int WarmupSets = 0,
    BodyWeightSnapshot? BodyWeight = null, NutritionTrainingContext? NutritionContext = null,
    double? SystemVolumeKg = null, DateTime? PausedAt = null, long PausedSeconds = 0, int PrCount = 0, SessionRestView? Rest = null, bool RestoreIncludesRemovedExercises = false,
    List<FinishPlanEditView>? ProgramUpdates = null, Guid? ActiveExerciseId = null, DateTime? ActiveExerciseUpdatedAt = null,
    bool Manual = false);

public sealed record WorkoutActivityItem(Guid Id, string Name, string Status, DateOnly Date,
    int? WorkingSets = null, int? TrainingMinutes = null);

public record SessionSubstitutionInput(Guid SessionExerciseId, Guid? ReplacementExerciseId, string ReplacementName,
    int? Revision, Guid? IdempotencyId);

public sealed partial class WorkoutService(
    AppDb db,
    CatalogService catalog,
    TemplateService templates,
    ProgressionService progression,
    NutritionContextService nutrition,
    ProgramService programs,
    GoogleHealthWorkoutSyncService? workoutSync = null,
    Microsoft.Extensions.Caching.Memory.IMemoryCache? readCache = null)
{
    // Keep the pre-phase constructor usable for integrations and focused tests that create the
    // service directly. The application container resolves the primary constructor above.
    public WorkoutService(AppDb db, CatalogService catalog, TemplateService templates,
        ProgressionService progression, NutritionContextService nutrition)
        : this(db, catalog, templates, progression, nutrition, CreateProgramService(db, templates), null)
    {
    }

    private static ProgramService CreateProgramService(AppDb db, TemplateService templates)
    {
        var progress = new ProgramProgressService(db);
        return new ProgramService(db, templates, progress, new ProgramLifecycleService(db, templates, progress));
    }

    public async Task<SessionView?> Active(CancellationToken ct)
    {
        var session = await db.Workouts.AsNoTracking().SingleOrDefaultAsync(w => w.Active, ct);
        return session == null ? null : await View(session, ct);
    }

    public async Task<SessionView> Get(Guid id, CancellationToken ct)
    {
        var session = await db.Workouts.AsNoTracking().SingleOrDefaultAsync(w => w.Id == id, ct);
        Validation.Require(session != null, "That workout no longer exists.", 404);
        return await View(session!, ct);
    }

    /// A set patch, the logger's hot path, skips the load grid: the client keeps the one it has.
    public async Task<SessionView> View(WorkoutSession session, CancellationToken ct, bool loadGrids = true)
    {
        return (await Views([session], ct, loadGrids))[session.Id];
    }

    /// Loads a collection of sessions with one exercise query and one set query.
    /// History and training-summary pages used to call View once per row, which
    /// multiplied the same two database round trips by the page size.
    public async Task<Dictionary<Guid, SessionView>> Views(IReadOnlyList<WorkoutSession> sessions, CancellationToken ct, bool loadGrids = true)
    {
        if (sessions.Count == 0) return [];
        var sessionIds = sessions.Select(s => s.Id).ToList();
        var exercises = await db.SessionExercises.AsNoTracking()
            .Where(e => sessionIds.Contains(e.SessionId)).OrderBy(e => e.SessionId).ThenBy(e => e.Position).ToListAsync(ct);
        var exerciseIds = exercises.Select(e => e.Id).ToList();
        var sets = exerciseIds.Count == 0 ? [] : await db.Sets.AsNoTracking()
            .Where(s => exerciseIds.Contains(s.SessionExerciseId)).OrderBy(s => s.Position).ToListAsync(ct);

        var views = await WorkoutViewBuilder.BuildViews(db, sessions, exercises, sets, ct);
        if (!loadGrids) return views;
        var gymBySession = sessions.ToDictionary(s => s.Id, s => s.GymProfileId);
        return await WithLoadGrids(views, ct, gymBySession);
    }

    /// Attaches the session's own gym load grid to a single active view (e.g. after a hot-path watch patch).
    public async Task<SessionView> WithSessionLoadGrids(SessionView view, CancellationToken ct)
    {
        if (!view.Active) return view;
        var gymId = await db.Workouts.AsNoTracking().Where(w => w.Id == view.Id).Select(w => w.GymProfileId).SingleOrDefaultAsync(ct);
        return (await WithLoadGrids(new Dictionary<Guid, SessionView> { [view.Id] = view }, ct,
            new Dictionary<Guid, Guid?> { [view.Id] = gymId }))[view.Id];
    }

    /// An active workout carries its recorded gym's load grid for each exercise, read fresh on every
    /// view, so offline recovery and every logger control step and snap against the weights the
    /// server suggests from, and settings changed elsewhere reach an open workout on its next read.
    /// Finished history keeps none: its weights are what was lifted, not something to step.
    private async Task<Dictionary<Guid, SessionView>> WithLoadGrids(Dictionary<Guid, SessionView> views, CancellationToken ct,
        IReadOnlyDictionary<Guid, Guid?>? gymBySession = null)
    {
        var active = views.Values.Where(view => view.Active).ToList();
        if (active.Count == 0) return views;
        foreach (var group in active.GroupBy(view => gymBySession?.GetValueOrDefault(view.Id)))
        {
            var rules = await progression.LoadInfo(group.SelectMany(view => view.Exercises).Select(e => e.ExerciseId), ct,
                gymProfileId: group.Key);
            foreach (var view in group)
                views[view.Id] = view with
                {
                    Exercises = view.Exercises.Select(exercise => exercise.ExerciseId is { } id && rules.TryGetValue(id, out var rule)
                        ? exercise with { LoadStepKg = rule.StepKg, AvailableLoadsKg = rule.AvailableLoadsKg }
                        : exercise).ToList()
                };
        }
        return views;
    }


    private const string StartOperation = "start-workout";

    /// Start-time snapshots are the contract: all set suggestions and Nutrition context are made
    /// once here, then saved on the session so later settings/history changes cannot rewrite them.
    public async Task<SessionView> Start(Guid? templateId, string? name, CancellationToken ct, Guid? mutationId = null)
    {
        const string operation = StartOperation;
        var requestHash = mutationId is null ? "" : Fingerprint(new { templateId, name });
        // Nutrition is advisory and may require a peer HTTP/KMS round trip. Resolve it before
        // taking the account mutation lock so a slow provider cannot block saves, finishes, or
        // another tab. The active-workout and template checks below are repeated under the lock;
        // the context is frozen only after those authoritative checks succeed.
        var contextResult = await nutrition.Get(ct);
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        if (await ReplayWorkoutMutation(null, mutationId, operation, requestHash, ct) is { } replay)
        {
            Validation.Require(replay.Active, "That workout is already finished.", 409);
            return replay;
        }
        Validation.Require(!await db.Workouts.AnyAsync(w => w.Active, ct), "Finish or discard your current workout before starting another.", 409);
        WorkoutTemplate? template = null;
        Guid? programDayProgressId = null;
        string? programName = null;
        if (templateId is { } id)
        {
            template = await db.Templates.AsNoTracking().SingleOrDefaultAsync(t => t.Id == id, ct);
            Validation.Require(template != null, "That workout plan no longer exists.", 404);
            Validation.Require(!template!.IsRestDay, "That slot is a rest day.", 409);
            if (template.ProgramId is { } programId)
            {
                var day = await programs.PendingWorkoutDay(programId, template.Id, ct);
                programDayProgressId = day.Id;
                programName = await db.Programs.AsNoTracking().Where(p => p.Id == programId).Select(p => p.Name).SingleOrDefaultAsync(ct);
            }
        }
        else Validation.Name(name, "Workout name");

        var context = contextResult.Context;
        var bodyWeight = ChooseBodyWeight(context);
        var session = new WorkoutSession
        {
            UserId = db.CurrentUser!.Value,
            GymProfileId = await GymProfiles.EnsureActive(db, ct),
            TemplateId = template?.Id,
            ProgramId = template?.ProgramId,
            ProgramNameSnapshot = programName,
            ProgramDayProgressId = programDayProgressId,
            Name = template?.Name ?? name!.Trim(),
            Active = true,
            BodyWeightSnapshotJson = bodyWeight is null ? "" : Json.Write(bodyWeight),
            NutritionContextJson = context is null ? "" : Json.Write(context),
            NutritionContextRevision = context?.Revision
        };
        db.Workouts.Add(session);

        if (template != null) await PlanSessionSets(session, template, contextResult, bodyWeight, ct);
        session.StartPlanJson = Json.Write(db.SessionExercises.Local.Where(row => row.SessionId == session.Id)
            .OrderBy(row => row.Position).Select(SessionStartPlan.Capture).ToList());
        await RecordWorkoutMutation(mutationId, session.Id, operation, requestHash, ct, receiptChecked: true);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return await Get(session.Id, ct);
    }

    private static string ResolveResistanceMode(string loadModel, string exerciseName) => ResistanceVariant.For(loadModel, exerciseName);

    // A weighted or assisted warm-up still enters its load the same way; other warm-ups keep the
    // bodyweight marker they have always carried.
    private static string WarmupResistanceMode(string loadModel, string exerciseName) =>
        loadModel == LoadModels.FullBodyweight ? ResolveResistanceMode(loadModel, exerciseName) : ResistanceModes.Bodyweight;

    private static BodyWeightSnapshot? ChooseBodyWeight(NutritionTrainingContext? context)
    {
        if (context is null || !context.Confirmed) return null;
        var now = DateTime.UtcNow;
        var zone = SafeZone(context.TimeZone);
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(now, zone));
        var sameDayScale = context.ScaleWeightKg is > 0 && context.ScaleWeightDate == today;
        var recentTrend = context.TrendWeightKg is > 0 && context.TrendWeightDate is { } trendDate && trendDate >= today.AddDays(-7) && trendDate <= today;
        var recentScale = context.ScaleWeightKg is > 0 && context.ScaleWeightDate is { } scaleDate && scaleDate >= today.AddDays(-7) && scaleDate <= today;
        var source = sameDayScale ? "scale" : recentTrend ? "trend" : recentScale ? "scale" : null;
        var reference = sameDayScale ? context.ScaleWeightKg : recentTrend ? context.TrendWeightKg : recentScale ? context.ScaleWeightKg : null;
        if (reference is null) return null;
        return new BodyWeightSnapshot(context.ScaleWeightKg, context.ScaleWeightDate, context.TrendWeightKg, context.TrendWeightDate,
            reference, source, source == "scale" ? context.ScaleWeightDate : context.TrendWeightDate, "bodyweight-context-v2",
            context.Revision, now);
    }

    private static TimeZoneInfo SafeZone(string zone)
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(zone); }
        catch { return TimeZoneInfo.Utc; }
    }

    private static bool BelongsToPhase(WorkoutTemplate template, ProgramPhase phase)
    {
        if (!string.Equals(template.Block.Trim(), phase.Block.Trim(), StringComparison.OrdinalIgnoreCase)) return false;
        if (!string.IsNullOrWhiteSpace(template.Phase))
            return string.Equals(template.Phase.Trim(), phase.Name.Trim(), StringComparison.OrdinalIgnoreCase);
        return string.IsNullOrWhiteSpace(phase.Block) ||
            string.Equals(phase.Name.Trim(), phase.Block.Trim(), StringComparison.OrdinalIgnoreCase) ||
            string.Equals(phase.Name.Trim(), "Program", StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsPhaseComplete(ProgramPhase phase, IEnumerable<WorkoutTemplate> rows,
        IReadOnlySet<Guid> completed, IReadOnlySet<Guid> skipped)
    {
        var ids = rows.Where(template => !template.IsRestDay && template.Week >= phase.WeekFrom && template.Week <= phase.WeekTo && BelongsToPhase(template, phase)).Select(template => template.Id).ToList();
        if (ids.Count > 0) return ids.All(id => completed.Contains(id) || skipped.Contains(id));
        return true;
    }

    /// Swap an exercise in the running session while preserving the source slot and all completed
    /// history. When the exercise is partially complete the unfinished sets move to a second row;
    /// the UI can therefore render one logical slot with an original and a continuation.
    public async Task<SessionView> Swap(Guid id, SessionSubstitutionInput input, CancellationToken ct)
    {
        var requestHash = Fingerprint(input);
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var session = await db.Workouts.SingleOrDefaultAsync(w => w.Id == id, ct);
        Validation.Require(session != null, "That workout no longer exists.", 404);
        var swapSession = session!;
        var replay = await ReplayWorkoutMutation(id, input.IdempotencyId, "workout.exercise.substitute", requestHash, ct);
        if (replay is not null)
        {
            await gate.Commit(ct);
            return replay;
        }
        Validation.Require(swapSession.Active, "This workout is already saved to your history.", 409);
        TemplateService.RequireFresh(input.Revision, swapSession.Revision);
        Validation.Name(input.ReplacementName, "Replacement exercise", 160);
        await catalog.RequireActive(input.ReplacementExerciseId, ct);
        var source = await db.SessionExercises.SingleOrDefaultAsync(e => e.Id == input.SessionExerciseId && e.SessionId == id, ct);
        Validation.Require(source != null, "That exercise is no longer in this workout.", 404);
        var sourceRow = source!;
        var replacementName = input.ReplacementName.Trim();
        if (input.ReplacementExerciseId is { } replacementId)
            replacementName = await catalog.NameFor(replacementId, ct);
        var replacementModel = input.ReplacementExerciseId is { } modelId
            ? (await catalog.LoadModelsFor([modelId], ct)).GetValueOrDefault(modelId, LoadModels.External)
            : LoadModels.External;
        var sets = await db.Sets.Where(s => s.SessionExerciseId == sourceRow.Id).OrderBy(s => s.Position).ToListAsync(ct);
        Validation.Require(!sets.Any(s => s.Done), "Cannot swap an exercise after completing sets.", 409);
        var groupKey = sourceRow.SwapGroupKey ?? Guid.NewGuid();
        sourceRow.SwapGroupKey = groupKey;
        sourceRow.OriginalExerciseId ??= sourceRow.ExerciseId;
        if (string.IsNullOrWhiteSpace(sourceRow.OriginalNameSnapshot)) sourceRow.OriginalNameSnapshot = sourceRow.NameSnapshot;
        sourceRow.ExerciseId = input.ReplacementExerciseId;
        sourceRow.NameSnapshot = replacementName;
        sourceRow.DemoUrl = DemoLinks.ForName(
            Json.Read<Dictionary<string, string>>(sourceRow.DemoLinksJson), replacementName) ?? "";
        sourceRow.LoadModel = replacementModel;
        sourceRow.ProgressionJson = "";
        sourceRow.IsReplacement = true;
        var repFill = SetsHoldingRepFill(sourceRow, sets);
        foreach (var set in sets) ClearUnfinishedSet(set, replacementModel, replacementName);
        await RefreshReplacementSuggestions(swapSession, sourceRow, sets, replacementModel, repFill, ct);
        db.ExerciseSubstitutions.Add(new ExerciseSubstitution
        {
            UserId = swapSession.UserId, SessionId = swapSession.Id, SourceTemplateExerciseId = sourceRow.SourceTemplateExerciseId,
            SourceSlotKey = sourceRow.SourceSlotKey, SourcePhaseId = sourceRow.SourcePhaseId, OriginalExerciseId = sourceRow.OriginalExerciseId,
            OriginalName = sourceRow.OriginalNameSnapshot, ReplacementExerciseId = input.ReplacementExerciseId, ReplacementName = replacementName,
            Scope = sourceRow.SourcePhaseId is null ? "slot" : "phase", PendingRetention = sourceRow.SourcePhaseId is not null
        });
        swapSession.Revision++;
        await RecordWorkoutMutation(input.IdempotencyId, id, "workout.exercise.substitute", requestHash, ct, receiptChecked: true);
        await db.SaveChangesAsync(ct); await gate.Commit(ct);
        return await Get(id, ct);
    }

    private static void ClearUnfinishedSet(CompletedSet set, string replacementModel, string replacementName)
    {
        set.WeightKg = null; set.SystemLoadKg = null; set.SuggestionJson = "";
        set.Rpe = null; set.Rir = null;
        set.ResistanceMode = set.Warmup ? WarmupResistanceMode(replacementModel, replacementName) : ResolveResistanceMode(replacementModel, replacementName);
    }

    /// Finishing keeps only completed sets, so an untouched suggestion never becomes history. `askLater` is for a device
    /// that cannot ask about future workouts itself: the phone asks when it is next opened.
    public async Task<SessionView> Finish(Guid id, int? revision, CancellationToken ct, bool retainExerciseSwaps = false,
        Guid? mutationId = null, DateTimeOffset? finishedAt = null, FinishPlanUpdateInput? planUpdate = null, bool askLater = false)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var session = await db.Workouts.SingleOrDefaultAsync(w => w.Id == id, ct);
        Validation.Require(session != null, "That workout no longer exists.", 404);
        var finishRequest = new FinishMutation(revision, retainExerciseSwaps, finishedAt?.ToUniversalTime());
        var requestHash = planUpdate is null ? Fingerprint(finishRequest) : Fingerprint(new { Finish = finishRequest, PlanUpdate = planUpdate });
        var replay = await ReplayWorkoutMutation(id, mutationId, "workout.finish", requestHash, ct);
        if (replay is not null)
        {
            await gate.Commit(ct);
            return replay;
        }
        Validation.Require(session!.Active, "This workout is already saved to your history.", 409);
        Validation.Require(mutationId is null || mutationId != Guid.Empty, "The mutation identity is invalid.");
        Validation.Require(finishedAt is null || mutationId is not null,
            "A client-provided finish time requires an operation identity.");
        TemplateService.RequireFresh(revision, session.Revision);
        var completedAt = ResolveFinishedAt(session, finishedAt);
        Validation.Require(session.LastTimingEventAt is null || completedAt >= session.LastTimingEventAt,
            "The finish time must follow the last pause or resume.", 409);
        var exercises = await db.SessionExercises.Where(e => e.SessionId == id).ToListAsync(ct);
        var ids = exercises.Select(e => e.Id).ToList();
        var sets = await db.Sets.Where(s => ids.Contains(s.SessionExerciseId)).ToListAsync(ct);
        // A workout of warm-ups alone records no training, and the phone and watch refuse it too.
        Validation.Require(sets.Any(s => s.Done && !s.Warmup), "Complete at least one working set to save this workout.");
        Validation.Require(planUpdate is null || !retainExerciseSwaps, "Choose one program update method.");
        if (planUpdate is not null)
            session.ProgramUpdatesJson = Json.Write(await ApplyFinishPlan(session, planUpdate, ct));
        else if (askLater) await HoldPlanReview(session, exercises, sets, ct);
        db.Sets.RemoveRange(sets.Where(s => !s.Done));
        foreach (var exercise in exercises.Where(e => !sets.Any(s => s.Done && s.SessionExerciseId == e.Id))) db.SessionExercises.Remove(exercise);

        var pending = await db.ExerciseSubstitutions.Where(s => s.SessionId == id && s.PendingRetention).ToListAsync(ct);
        // The legacy retainExerciseSwaps flag matched later days by slot or position and could
        // rewrite unrelated exercises. It is accepted from older clients and queued finishes but
        // never applied: a swap stays on this workout unless the finish review carries it.
        foreach (var record in pending) record.PendingRetention = false;

        // The legacy estimate remains useful for charts; use effective system load for a full
        // bodyweight set and entered load for external work. Technique sets are not
        // straight-set strength, so they never move the trend. A finish dated before a workout already
        // in history (an offline log that syncs late) is replayed in date order after saving instead.
        var backdated = await FinishesBeforeLaterHistory(id, completedAt, exercises, ct);
        if (!backdated) await progression.Record(exercises.Select(e =>
        {
            var techniques = SetTechniques.ByPosition(e.PrescriptionJson);
            return (e.ExerciseId, e.NameSnapshot,
                sets.Where(s => s.SessionExerciseId == e.Id && s.Done && !s.Warmup && s.DurationSeconds == null
                        && SetTechniques.IsStrengthEvidence(techniques, s.Position)
                        && !(e.LoadModel == LoadModels.External && ResistanceVariant.LoadIsHelp(e.LoadModel, s.ResistanceMode, e.NameSnapshot)))
                    .OrderBy(s => s.Position)
                    .Select(s => new PreviousSet(LoadModels.ComparableLoad(e.LoadModel, s.WeightKg, s.SystemLoadKg), s.Reps, s.Rpe, s.Rir)).ToList());
        }).ToList(), ct);

        if (session.PausedAt is { } pauseStart)
        {
            Validation.Require(completedAt >= pauseStart, "The finish time must follow the pause start.", 409);
            session.PausedSeconds += (long)Math.Round((completedAt - pauseStart).TotalSeconds, MidpointRounding.AwayFromZero);
            session.PausedAt = null;
        }
        session.Active = false; session.FinishedAt = completedAt; session.LastTimingEventAt = completedAt; session.Revision++;
        await RecordWorkoutMutation(mutationId, id, "workout.finish", requestHash, ct, receiptChecked: true);
        await db.SaveChangesAsync(ct);
        if (backdated) await RebuildProgress(exercises, ct);
        if (session.ProgramId is not null || session.TemplateId is not null) await programs.CompleteWorkout(session, ct);
        if (workoutSync is not null) await workoutSync.QueueWorkoutAsync(id, isDelete: false, ct);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return await Get(id, ct);
    }

    public async Task Discard(Guid id, CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var session = await db.Workouts.SingleOrDefaultAsync(w => w.Id == id, ct);
        if (session is null)
        {
            // Discarding an offline-started workout before its start syncs removes the prepared
            // snapshot too, so a delayed start request cannot open it on the server afterward.
            var prepared = await db.PreparedWorkouts.SingleOrDefaultAsync(row => row.Id == id, ct);
            Validation.Require(prepared is not null, "That workout no longer exists.", 404);
            db.PreparedWorkouts.Remove(prepared!);
            await db.SaveChangesAsync(ct);
            await gate.Commit(ct);
            return;
        }
        Validation.Require(session.Active, "A saved workout is deleted from your history, not discarded.", 409);
        await Remove(session, ct); await db.SaveChangesAsync(ct); await gate.Commit(ct);
    }

    public async Task DeleteFromHistory(Guid id, CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var session = await db.Workouts.SingleOrDefaultAsync(w => w.Id == id && !w.Active, ct);
        Validation.Require(session != null, "That workout is not in your history.", 404);
        var removed = await db.SessionExercises.AsNoTracking().Where(e => e.SessionId == id).ToListAsync(ct);
        if (workoutSync is not null) await workoutSync.QueueWorkoutAsync(id, isDelete: true, ct);
        await Remove(session!, ct);
        await db.SaveChangesAsync(ct);
        await RebuildProgress(removed, ct);
        await gate.Commit(ct);
    }

    private async Task Remove(WorkoutSession session, CancellationToken ct)
    {
        var ids = await db.SessionExercises.Where(e => e.SessionId == session.Id).Select(e => e.Id).ToListAsync(ct);
        db.Sets.RemoveRange(await db.Sets.Where(s => ids.Contains(s.SessionExerciseId)).ToListAsync(ct));
        db.SessionExercises.RemoveRange(await db.SessionExercises.Where(e => e.SessionId == session.Id).ToListAsync(ct));
        db.ExerciseSubstitutions.RemoveRange(await db.ExerciseSubstitutions.Where(s => s.SessionId == session.Id).ToListAsync(ct));
        db.Workouts.Remove(session);
    }

    public async Task<HistoryPage> History(int page, int size, CancellationToken ct)
    {
        Validation.Require(page >= 0 && size is > 0 and <= 100, "Invalid page request.");
        var query = db.Workouts.AsNoTracking().Where(w => w.FinishedAt != null).OrderByDescending(w => w.StartedAt).ThenByDescending(w => w.Id);
        var total = await query.CountAsync(ct);
        var offset = (long)page * size;
        if (offset >= total) return new HistoryPage(total, page, size, []);
        var rows = await query.Skip((int)offset).Take(size).ToListAsync(ct);
        var byId = await Views(rows, ct);
        var views = rows.Select(row => byId[row.Id]).ToList();
        return new HistoryPage(total, page, size, views);
    }

    public async Task<HistoryCursorPage> HistoryCursor(DateTime? beforeAt, Guid? beforeId, int size, CancellationToken ct)
    {
        Validation.Require(size is > 0 and <= 100, "Invalid page request.");
        var query = db.Workouts.AsNoTracking().Where(w => w.FinishedAt != null);
        if (beforeAt is { } cursorAt && beforeId is { } cursorId)
        {
            cursorAt = HistoryCursorTime.Utc(cursorAt);
            // The redundant bound lets the index seek to the cursor.
            query = query.Where(w => w.StartedAt <= cursorAt && (w.StartedAt < cursorAt || (w.StartedAt == cursorAt && w.Id.CompareTo(cursorId) < 0)));
        }
        var rows = await query.OrderByDescending(w => w.StartedAt).ThenByDescending(w => w.Id).Take(size + 1).ToListAsync(ct);
        var pageRows = rows.Take(size).ToList();
        var byId = await Views(pageRows, ct);
        var views = pageRows.Select(row => byId[row.Id]).ToList();
        var hasMore = rows.Count > size;
        var last = pageRows.LastOrDefault();
        return new HistoryCursorPage(views, hasMore && last is not null ? last.StartedAt : null,
            hasMore && last is not null ? last.Id : null);
    }

    private static double? ComputeSystemLoad(WorkoutSession session, string loadModel, string resistanceMode, double? input)
    {
        if (loadModel != LoadModels.FullBodyweight || string.IsNullOrWhiteSpace(session.BodyWeightSnapshotJson)) return null;
        var snapshot = Json.Read<BodyWeightSnapshot>(session.BodyWeightSnapshotJson);
        if (snapshot.ReferenceKg is not { } reference) return null;
        return resistanceMode switch
        {
            ResistanceModes.Bodyweight => reference,
            ResistanceModes.Added when input is { } added => reference + added,
            ResistanceModes.Assistance when input is { } assistance => Math.Max(0, reference - assistance),
            _ => null
        };
    }

    private static T? ReadOptional<T>(string json) where T : class
        => string.IsNullOrWhiteSpace(json) ? null : Json.Read<T>(json);
}

public record HistoryPage(int Total, int Page, int Size, List<SessionView> Sessions);
public record HistoryCursorPage(List<SessionView> Sessions, DateTime? NextBeforeAt, Guid? NextBeforeId);
