using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// LoadStepKg is optional: without one the exercise follows the account rule for its equipment.
public record CustomExerciseInput(string Name, string? Muscle, string? Equipment,
    double? LoadStepKg = null, string LoadModel = LoadModels.External, string? MovementPattern = null,
    List<string>? SecondaryMuscles = null, string? Category = null, string? TrackingMode = null,
    string WeightBasis = WeightBases.Total);

public record CustomExerciseView(Guid Id, string Name, string Muscle, string Equipment,
    double LoadStepKg, string LoadModel, string MovementPattern, bool Archived, DateTime CreatedAt,
    List<string>? SecondaryMuscles = null, string Category = ExerciseCategories.FreeWeights, string TrackingMode = TrackingModes.Reps,
    string WeightBasis = WeightBases.Total);

public record ExerciseMetricPoint(DateOnly Date, Guid SessionId, string SessionName,
    double? Estimated1RmKg, double? LoadKg, double? VolumeKg, int? Reps, bool Partial, string? Rir = null);

public record ExerciseHistoryRow(Guid SessionId, string SessionName, DateOnly Date, int SetCount,
    double? VolumeKg, bool Partial, DateTime? FinishedAt, string? ProgramName = null);

public record ExerciseHistoryClearView(DateTime ClearedAt, int RemovedSets, int AffectedWorkouts);

public record ExerciseInsight(Guid Id, string Name, string Muscle, string Equipment,
    string LoadModel, double LoadStepKg, bool IsCustom, bool Archived, int Sessions, int SetCount,
    int ClearableSetCount,
    double? Estimated1RmKg, DateOnly? Estimated1RmDate, double? HeaviestKg, int? HeaviestReps,
    DateOnly? HeaviestDate, double? LargestSetVolumeKg, DateOnly? LargestSetVolumeDate,
    double? LargestSessionVolumeKg, DateOnly? LargestSessionVolumeDate, int? RepPr,
    DateOnly? RepPrDate, DateOnly? LastPerformedDate, bool PartialVolume, List<ExerciseMetricPoint> Points,
    List<ExerciseHistoryRow> History, int Page, int Size, int TotalHistoryRows,
    double? ExternalLoadPrKg = null, double? AddedLoadPrKg = null, double? AssistanceReductionPrKg = null,
    double? SystemLoadPrKg = null, List<ExerciseHistoryClearView>? HistoryClears = null,
    string Category = ExerciseCategories.FreeWeights, string WeightBasis = WeightBases.Total,
    string TrackingMode = TrackingModes.Reps, List<string>? SecondaryMuscles = null,
    List<RepMaxRecord>? RepMaxes = null);

public record ExerciseClearPreview(Guid ExerciseId, string Name, int AffectedWorkouts, int AffectedSets,
    bool HasActiveWorkout, bool CanClear, string? ActiveWorkoutName = null, long HistoryRevision = 0);
public record ExerciseClearConfirmation(int AffectedWorkouts, int AffectedSets, long? HistoryRevision);

/// Account-owned exercise creation and server-authoritative exercise analytics. The service keeps
/// the shared catalog read-only and uses stable exercise ids for every historical query.
public sealed partial class ExerciseService(AppDb db, IMemoryCache? cache = null, GoogleHealthWorkoutSyncService? workoutSync = null)
{
    public async Task<CustomExerciseView> Create(CustomExerciseInput input, CancellationToken ct)
    {
        Validation.Name(input.Name, "Exercise name", 160);
        var muscle = CustomExerciseOption(input.Muscle, MuscleRegions.All, "Choose a valid primary muscle.");
        var equipment = CustomExerciseOption(input.Equipment, GymEquipment.CustomExerciseOptions, "Choose valid equipment.");
        Validation.Text(input.MovementPattern, 80, "Movement pattern");
        Validation.Require((input.SecondaryMuscles ?? []).Count <= 8, "An exercise can have at most 8 secondary muscle groups.");
        var secondaryMuscles = (input.SecondaryMuscles ?? [])
            .Select(value => CustomExerciseOption(value, MuscleRegions.All, "Choose valid secondary muscles.")).ToList();
        Validation.Require(LoadModels.All.Contains(input.LoadModel), "Choose a valid load model.");
        Validation.Require(WeightBases.IsValid(input.WeightBasis), "Choose total or per-side weight.");
        Validation.Require(input.WeightBasis != WeightBases.PerSide || input.LoadModel == LoadModels.External,
            "Per-side weight requires an external load.");
        Validation.Require(input.TrackingMode is null || TrackingModes.All.Contains(input.TrackingMode), "Choose reps or time.");
        LoadRuleValidation.ValidateStep(input.LoadStepKg);
        var unit = await LoadRuleReader.AccountUnit(db, ct);
        var appStep = input.LoadModel == LoadModels.FullBodyweight ? Progression.DefaultStep(unit) : Progression.StepForEquipment(equipment, unit);
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var normalized = CatalogService.Normalize(input.Name);
        var sharedNames = await db.Exercises.AsNoTracking().Where(x => x.Active).Select(x => x.Name).ToListAsync(ct);
        Validation.Require(!sharedNames.Any(name => CatalogService.Normalize(name) == normalized),
            "That name is already in the shared exercise library.", 409);
        var customNames = await db.CustomExercises.AsNoTracking().Where(x => !x.Archived).Select(x => x.Name).ToListAsync(ct);
        Validation.Require(!customNames.Any(name => CatalogService.Normalize(name) == normalized),
            "You already have a custom exercise with that name.", 409);
        var row = new CustomExercise
        {
            UserId = db.CurrentUser!.Value, Name = input.Name.Trim(), Muscle = muscle,
            Equipment = equipment, Category = ExerciseCategories.Normalize(input.Category, equipment, input.LoadModel),
            LoadStepKg = appStep, LoadStepUnit = unit,
            LoadModel = input.LoadModel, MovementPattern = input.MovementPattern?.Trim() ?? "",
            TrackingMode = TrackingModes.Normalize(input.TrackingMode),
            WeightBasis = input.WeightBasis,
            SecondaryMusclesJson = Json.Write(CatalogService.NormalizeMuscles(muscle, secondaryMuscles))
        };
        db.CustomExercises.Add(row);
        // A step typed for this exercise is its own rule, so an equipment default never overrides it.
        if (input.LoadStepKg is { } own && Math.Abs(own - appStep) > 1e-9)
            db.ExerciseLoadSettings.Add(new ExerciseLoadSetting
            {
                UserId = row.UserId, GymProfileId = await GymProfiles.EnsureActive(db, ct), Id = row.Id, LoadStepKg = own,
                LoadStepUnit = unit, Revision = 1
            });
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return View(row);
    }

    private static string CustomExerciseOption(string? supplied, IReadOnlyList<string> options, string error)
    {
        if (string.IsNullOrWhiteSpace(supplied)) return "";
        var option = options.FirstOrDefault(value => value.Equals(supplied.Trim(), StringComparison.OrdinalIgnoreCase));
        return option ?? throw new DomainException(error);
    }

    public async Task ArchiveCustom(Guid id, CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var row = await db.CustomExercises.SingleOrDefaultAsync(x => x.Id == id, ct);
        Validation.Require(row != null, "That custom exercise no longer exists.", 404);
        Validation.Require(!row!.Archived, "That custom exercise is already deleted.", 409);
        Validation.Require(!await db.SessionExercises.AnyAsync(x => x.ExerciseId == id && db.Workouts.Any(w => w.Id == x.SessionId && w.Active), ct),
            "Finish or discard the active workout before deleting this exercise.", 409);
        row.Archived = true;
        row.ArchivedAt = DateTime.UtcNow;
        row.Revision++;
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
    }

    public const int MaxPointsPerRange = 2000;

    private sealed record FinishedExerciseRow(Guid Id, Guid SessionId, string LoadModel, string PrescriptionJson);
    private sealed record FinishedSessionRow(Guid Id, string Name, DateTime? FinishedAt, Guid? ProgramId, string? ProgramNameSnapshot);
    private sealed record FinishedSetRow(
        Guid Id, Guid SessionExerciseId, bool Done, bool Warmup, int? DurationSeconds,
        int Position, double? WeightKg, double? SystemLoadKg, int? Reps, double? Rpe, string? Rir, string ResistanceMode);

    private Task<long> HistoryRevision(CancellationToken ct) =>
        db.ResourceGenerations.AsNoTracking().Select(row => row.History).SingleOrDefaultAsync(ct);

    public async Task<ExerciseClearPreview> ClearPreview(Guid id, CancellationToken ct)
    {
        var revision = await HistoryRevision(ct);
        var meta = await Metadata(id, ct);
        var rows = await FinishedExerciseRows(id, ct);
        var exerciseIds = rows.Select(x => x.Id).ToList();
        var sets = 0;
        foreach (var chunk in exerciseIds.Chunk(1000))
            sets += await db.Sets.CountAsync(x => chunk.Contains(x.SessionExerciseId), ct);
        var reading = await OpenWorkoutReading(id, ct);
        var active = reading is not null;
        return new ExerciseClearPreview(id, meta.Name, rows.Select(x => x.SessionId).Distinct().Count(), sets, active, !active && sets > 0, reading, revision);
    }

    /// <summary>
    /// The name of the open workout that includes this exercise, if any. That workout reads the
    /// exercise's history for the targets and personal-best baselines it froze at start, its "Last
    /// time" figures and the progress rebuilt when it finishes, so the history may not be cleared
    /// under it. An open workout without the exercise reads none of it and does not block.
    /// </summary>
    private Task<string?> OpenWorkoutReading(Guid id, CancellationToken ct)
        => db.Workouts.Where(workout => workout.Active && db.SessionExercises.Any(row => row.SessionId == workout.Id && row.ExerciseId == id))
            .Select(workout => workout.Name).FirstOrDefaultAsync(ct);

    public async Task<ExerciseClearPreview> ClearHistory(Guid id, CancellationToken ct, ExerciseClearConfirmation? confirmation = null)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var meta = await Metadata(id, ct);
        // Tracked, unlike the read-only uses: the rows' stored progression is reset below and must be saved.
        var rows = await FinishedExerciseRowsQuery(id).AsTracking().ToListAsync(ct);
        // Checked again under the lock: a workout started since the preview cannot have its history cleared away.
        var reading = await OpenWorkoutReading(id, ct);
        Validation.Require(reading is null,
            $"Finish or discard “{reading}” before clearing this exercise's history. It includes this exercise and uses its history for today's targets and records.", 409);
        var exerciseIds = rows.Select(x => x.Id).ToList();
        var sets = new List<CompletedSet>();
        foreach (var chunk in exerciseIds.Chunk(1000))
            sets.AddRange(await db.Sets.Where(x => chunk.Contains(x.SessionExerciseId)).ToListAsync(ct));
        var affectedWorkouts = rows.Select(x => x.SessionId).Distinct().Count();
        if (confirmation is not null)
            Validation.Require(confirmation.AffectedSets == sets.Count && confirmation.AffectedWorkouts == affectedWorkouts &&
                confirmation.HistoryRevision == await HistoryRevision(ct),
                "Workout history changed. Review the updated totals before clearing.", 409);
        db.Sets.RemoveRange(sets);
        foreach (var row in rows)
        {
            // A finished session remains a date/note placeholder, but its old progression
            // suggestion must not survive a history reset in an export or a later view.
            row.ProgressionJson = "";
            row.Revision++;
        }
        var progress = await db.Progress.Where(x => x.ExerciseId == id).ToListAsync(ct);
        db.Progress.RemoveRange(progress);
        if (sets.Count > 0)
            db.ExerciseHistoryClears.Add(new ExerciseHistoryClear
            {
                UserId = db.CurrentUser!.Value, ExerciseId = id, NameSnapshot = meta.Name,
                RemovedSets = sets.Count, AffectedWorkouts = affectedWorkouts
            });
        await db.SaveChangesAsync(ct);
        if (workoutSync is not null)
        {
            foreach (var sessionId in rows.Select(x => x.SessionId).Distinct())
                await workoutSync.QueueWorkoutAsync(sessionId, isDelete: false, ct);
            await db.SaveChangesAsync(ct);
        }
        await gate.Commit(ct);
        return new ExerciseClearPreview(id, meta.Name, affectedWorkouts, sets.Count, false, false);
    }

    /// The selected range's chart points and one page of history, cut from the whole-history insight.
    private static ExerciseInsight Slice(ExerciseInsight full, string? range, int page, int size, TimeZoneInfo zone)
    {
        var today = LocalDay(DateTime.UtcNow, zone);
        var cutoff = range switch
        {
            "1m" => today.AddMonths(-1),
            "6m" => today.AddMonths(-6),
            "1y" => today.AddYears(-1),
            "all" => DateOnly.MinValue,
            _ => today.AddMonths(-3)
        };
        var inRange = full.Points.Where(x => x.Date >= cutoff);
        var cappedPoints = inRange.TakeLast(MaxPointsPerRange).ToList();
        return full with
        {
            Points = cappedPoints,
            History = full.History.Skip(page * size).Take(size).ToList(),
            Page = page, Size = size
        };
    }

    /// The calendar day a stored UTC instant falls on for the reader, so the chart, the records and
    /// the history list name the day the lifter trained on.
    private static DateOnly LocalDay(DateTime utc, TimeZoneInfo zone)
        => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone));

    /// An absent or unknown zone reads as UTC rather than failing the whole view over a date label.
    private static TimeZoneInfo ReaderZone(string? timeZone)
        => !string.IsNullOrWhiteSpace(timeZone) && TimeZoneInfo.TryFindSystemTimeZoneById(timeZone.Trim(), out var zone)
            ? zone : TimeZoneInfo.Utc;

    /// Every chart point and history row; Slice narrows them to what was requested.
    private async Task<ExerciseInsight> BuildInsight(Guid id, TimeZoneInfo zone, CancellationToken ct)
    {
        var meta = await Metadata(id, ct);
        // This reads the exercise's whole history, so it leaves out the start-of-workout snapshots.
        var exerciseRowsQuery = FinishedExerciseRowsQuery(id).WithoutSnapshots();
        var rows = await exerciseRowsQuery
            .Select(r => new FinishedExerciseRow(r.Id, r.SessionId, r.LoadModel, r.PrescriptionJson))
            .ToListAsync(ct);
        var finishedSessionIds = exerciseRowsQuery.Select(r => r.SessionId);
        var sessions = await db.Workouts.AsNoTracking().WithoutSnapshots()
            .Where(x => finishedSessionIds.Contains(x.Id))
            .Select(x => new FinishedSessionRow(x.Id, x.Name, x.FinishedAt, x.ProgramId, x.ProgramNameSnapshot))
            .ToDictionaryAsync(x => x.Id, ct);
        var finishedRowIds = exerciseRowsQuery.Select(r => r.Id);
        var allSets = rows.Count == 0 ? [] : await db.Sets.AsNoTracking().WithoutSnapshots()
            .Where(x => finishedRowIds.Contains(x.SessionExerciseId))
            .Select(s => new FinishedSetRow(
                s.Id, s.SessionExerciseId, s.Done, s.Warmup, s.DurationSeconds,
                s.Position, s.WeightKg, s.SystemLoadKg, s.Reps, s.Rpe, s.Rir, s.ResistanceMode))
            .ToListAsync(ct);
        var sets = allSets.Where(x => x.Done && !x.Warmup).ToList();
        var byExercise = rows.ToDictionary(x => x.Id);
        double? RecordedLoad(FinishedSetRow set) => EffectiveLoad(set, byExercise[set.SessionExerciseId].LoadModel);
        // Technique sets (partials, myo-reps, drop sets) count as work and volume, but their load
        // and reps are not straight-set strength, so estimates and records read straight sets only.
        var techniques = rows.ToDictionary(x => x.Id, x => SetTechniques.ByPosition(x.PrescriptionJson));
        var strengthSets = sets.Where(x => x.DurationSeconds is null && SetTechniques.IsStrengthEvidence(techniques[x.SessionExerciseId], x.Position)).ToList();
        var strengthIds = strengthSets.Select(x => x.Id).ToHashSet();
        var setsBySession = sets.ToLookup(x => byExercise[x.SessionExerciseId].SessionId);
        var records = new List<(Guid SessionId, DateOnly Date, string Name, double? E1rm, double? Load, double? Volume, int? Reps, bool Partial, string? Rir)>();
        foreach (var group in rows.GroupBy(x => x.SessionId))
        {
            var session = sessions[group.Key];
            var groupSets = setsBySession[group.Key].ToList();
            if (groupSets.Count == 0) continue;
            var partial = groupSets.Any(x => x.DurationSeconds is null && byExercise[x.SessionExerciseId].LoadModel is LoadModels.External or LoadModels.FullBodyweight
                && RecordedLoad(x) is null);
            var volume = groupSets.Where(x => x.DurationSeconds is null).Select(x => (Load: RecordedLoad(x), x.Reps)).Where(x => x.Load is not null && x.Reps is not null)
                .Select(x => x.Load!.Value * x.Reps!.Value).ToList();
            var groupStrength = groupSets.Where(x => strengthIds.Contains(x.Id)).ToList();
            // The same optional-effort estimate as session records and %1RM loads, so an unrated set counts here too.
            var estimates = groupStrength.Select(x => Progression.Estimate1Rm(RecordedLoad(x), x.Reps, x.Rpe, x.Rir)).Where(x => x is not null).Select(x => x!.Value).ToList();
            var best = groupStrength.Where(x => RecordedLoad(x) is not null).OrderByDescending(x => RecordedLoad(x)).ThenByDescending(x => x.Reps).FirstOrDefault();
            // The row reads as one set: the heaviest load with its own reps, never reps from a lighter
            // back-off set. Only a session with no load to show falls back to its most reps.
            var rep = best ?? groupStrength.Where(x => x.Reps is not null).OrderByDescending(x => x.Reps).FirstOrDefault();
            records.Add((group.Key, LocalDay(session.FinishedAt!.Value, zone), session.Name,
                estimates.Count == 0 ? null : estimates.Max(), best == null ? null : RecordedLoad(best),
                volume.Count == 0 ? null : volume.Sum(), rep?.Reps, partial,
                // The effort behind the row's own set, since it is what separates two rows that read the same load and reps.
                rep is null ? null : ExerciseRepMaxes.ReserveText(rep.Rir, rep.Rpe)));
        }
        var chronological = records.OrderBy(x => x.Date).ToList();
        var history = records.OrderByDescending(x => x.Date).ThenByDescending(x => sessions[x.SessionId].FinishedAt).ToList();
        var programIds = sessions.Values.Where(session => session.ProgramId != null)
            .Select(session => session.ProgramId!.Value).Distinct().ToList();
        var programNames = programIds.Count == 0 ? new Dictionary<Guid, string>() : await db.Programs.AsNoTracking()
            .Where(program => programIds.Contains(program.Id))
            .Select(program => new { program.Id, program.Name })
            .ToDictionaryAsync(program => program.Id, program => program.Name, ct);
        var historyRows = history.Select(x => new ExerciseHistoryRow(x.SessionId, x.Name, x.Date,
            setsBySession[x.SessionId].Count(), x.Volume, x.Partial,
            sessions[x.SessionId].FinishedAt, sessions[x.SessionId].ProgramId is { } programId
                ? programNames.GetValueOrDefault(programId, sessions[x.SessionId].ProgramNameSnapshot ?? "Program unavailable")
                : sessions[x.SessionId].ProgramNameSnapshot)).ToList();
        var bestE = records.Where(x => x.E1rm is not null).OrderByDescending(x => x.E1rm).FirstOrDefault();
        var heavy = records.Where(x => x.Load is not null).OrderByDescending(x => x.Load).FirstOrDefault();
        var heaviestSet = strengthSets.Where(x => RecordedLoad(x) is not null)
            .OrderByDescending(x => RecordedLoad(x)).ThenByDescending(x => x.Reps).FirstOrDefault();
        var setRecords = strengthSets.Select(x => (Set: x, Session: sessions[byExercise[x.SessionExerciseId].SessionId], Load: RecordedLoad(x)))
            .Where(x => x.Load is not null && x.Set.Reps is not null).ToList();
        var largestSet = setRecords.OrderByDescending(x => x.Load!.Value * x.Set.Reps!.Value).FirstOrDefault();
        var largestSession = records.Where(x => x.Volume is not null).OrderByDescending(x => x.Volume).FirstOrDefault();
        var reps = meta.LoadModel is LoadModels.RepsOnly or LoadModels.BodyweightContextOnly
            ? strengthSets.Where(x => x.Reps is > 0).Select(x => (Set: (FinishedSetRow?)x, Session: sessions[byExercise[x.SessionExerciseId].SessionId], Load: (double?)null))
                .OrderByDescending(x => x.Set!.Reps).FirstOrDefault()
            : setRecords.Select(x => (Set: (FinishedSetRow?)x.Set, Session: x.Session, Load: (double?)x.Load)).OrderByDescending(x => x.Set!.Reps).FirstOrDefault();
        var last = records.OrderByDescending(x => x.Date).FirstOrDefault();
        var points = chronological.Select(x => new ExerciseMetricPoint(x.Date, x.SessionId, x.Name, x.E1rm, x.Load, x.Volume, x.Reps, x.Partial, x.Rir)).ToList();
        // Rep maxes name a load, so they read only movements whose entered load is the load moved.
        var repMaxes = meta.LoadModel == LoadModels.External
            ? ExerciseRepMaxes.From(setRecords.Select(x => (x.Set.Id, x.Set.Reps, x.Set.Rir, x.Set.Rpe, x.Load!.Value, LocalDay(x.Session.FinishedAt!.Value, zone))))
            : [];
        var externalLoads = strengthSets.Where(x => byExercise[x.SessionExerciseId].LoadModel == LoadModels.External && x.WeightKg is not null).Select(x => x.WeightKg!.Value).ToList();
        var bodyweightSets = strengthSets.Where(x => byExercise[x.SessionExerciseId].LoadModel == LoadModels.FullBodyweight).ToList();
        var addedLoads = bodyweightSets.Where(x => x.ResistanceMode == ResistanceModes.Added && x.WeightKg is not null).Select(x => x.WeightKg!.Value).ToList();
        var assistanceLoads = bodyweightSets.Where(x => x.ResistanceMode == ResistanceModes.Assistance && x.WeightKg is not null).Select(x => x.WeightKg!.Value).ToList();
        var systemLoads = bodyweightSets.Where(x => x.SystemLoadKg is not null).Select(x => x.SystemLoadKg!.Value).ToList();
        var clears = await db.ExerciseHistoryClears.AsNoTracking().Where(x => x.ExerciseId == id).OrderByDescending(x => x.ClearedAt)
            .Take(10).Select(x => new ExerciseHistoryClearView(x.ClearedAt, x.RemovedSets, x.AffectedWorkouts)).ToListAsync(ct);
        return new ExerciseInsight(id, meta.Name, meta.Muscle, meta.Equipment, meta.LoadModel, meta.LoadStepKg,
            meta.IsCustom, meta.Archived, records.Select(x => x.SessionId).Distinct().Count(), sets.Count, allSets.Count,
            bestE.E1rm, bestE.E1rm is null ? null : bestE.Date, heavy.Load, heaviestSet?.Reps,
            heaviestSet is null ? null : LocalDay(sessions[byExercise[heaviestSet.SessionExerciseId].SessionId].FinishedAt!.Value, zone), largestSet.Load is null ? null : largestSet.Load.Value * largestSet.Set.Reps!.Value,
            largestSet.Load is null ? null : LocalDay(largestSet.Session.FinishedAt!.Value, zone), largestSession.Volume,
            largestSession.Volume is null ? null : largestSession.Date,
            // An exercise can have finished sessions and still no set that states both a load and
            // reps — every load unknown, for instance — and the empty tuple's Set is null.
            reps.Set?.Reps, reps.Set?.Reps is null ? null : LocalDay(reps.Session.FinishedAt!.Value, zone),
            last.Date == default ? null : last.Date, records.Any(x => x.Partial), points, historyRows, 0, historyRows.Count, historyRows.Count,
            externalLoads.Count == 0 ? null : externalLoads.Max(),
            addedLoads.Count == 0 ? null : addedLoads.Max(),
            assistanceLoads.Count == 0 ? null : assistanceLoads.Min(),
            systemLoads.Count == 0 ? null : systemLoads.Max(), clears,
            meta.Category, meta.WeightBasis, meta.TrackingMode, meta.SecondaryMuscles, repMaxes);
    }

    // Weight basis, tracking mode and secondary muscles ride along so the details of an exercise
    // that has left the library (an archived custom one) still read its numbers the way it logged them.
    private async Task<(string Name, string Muscle, string Equipment, string Category, string LoadModel, double LoadStepKg, bool IsCustom, bool Archived,
        string WeightBasis, string TrackingMode, List<string> SecondaryMuscles)> Metadata(Guid id, CancellationToken ct)
    {
        var catalogRow = await db.Exercises.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        if (catalogRow != null)
            return (catalogRow.Name, catalogRow.Muscle, catalogRow.Equipment, catalogRow.Category, catalogRow.LoadModel, catalogRow.LoadStepKg, false, !catalogRow.Active,
                catalogRow.WeightBasis, TrackingModes.Normalize(catalogRow.TrackingMode), SecondaryMuscles(catalogRow.Muscle, catalogRow.SecondaryMusclesJson));
        var custom = await db.CustomExercises.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        Validation.Require(custom != null, "That exercise no longer exists.", 404);
        return (custom!.Name, custom.Muscle, custom.Equipment, custom.Category, custom.LoadModel, custom.LoadStepKg, true, custom.Archived,
            custom.WeightBasis, TrackingModes.Normalize(custom.TrackingMode), SecondaryMuscles(custom.Muscle, custom.SecondaryMusclesJson));
    }

    private static List<string> SecondaryMuscles(string muscle, string json)
        => CatalogService.NormalizeMuscles(muscle, string.IsNullOrWhiteSpace(json) ? [] : Json.Read<List<string>>(json));

    private async Task<List<SessionExercise>> FinishedExerciseRows(Guid id, CancellationToken ct)
        => await FinishedExerciseRowsQuery(id).ToListAsync(ct);

    private IQueryable<SessionExercise> FinishedExerciseRowsQuery(Guid id)
        => db.SessionExercises.AsNoTracking().Where(x => x.ExerciseId == id && db.Workouts.Any(w => w.Id == x.SessionId && w.FinishedAt != null));

    private static double? EffectiveLoad(FinishedSetRow set, string loadModel)
        => LoadModels.ComparableLoad(loadModel, set.WeightKg, set.SystemLoadKg);

    private static double? EffectiveLoad(CompletedSet set, string loadModel)
        => LoadModels.ComparableLoad(loadModel, set.WeightKg, set.SystemLoadKg);

    private static CustomExerciseView View(CustomExercise row)
        => new(row.Id, row.Name, row.Muscle, row.Equipment, row.LoadStepKg, row.LoadModel, row.MovementPattern, row.Archived, row.CreatedAt,
            CatalogService.NormalizeMuscles(row.Muscle, string.IsNullOrWhiteSpace(row.SecondaryMusclesJson) ? [] : Json.Read<List<string>>(row.SecondaryMusclesJson)),
            row.Category, TrackingModes.Normalize(row.TrackingMode), row.WeightBasis);
}
