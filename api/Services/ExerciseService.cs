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
    double? Estimated1RmKg, double? LoadKg, double? VolumeKg, int? Reps, bool Partial, string? Rir = null,
    int? HoldSeconds = null);

public record ExerciseHistorySet(Guid Id, double? WeightKg, int? Reps, int? DurationSeconds,
    double? Rpe, string? Rir, bool Warmup, string ResistanceMode);

public record ExerciseHistoryRow(Guid SessionId, string SessionName, DateOnly Date, int SetCount,
    double? VolumeKg, bool Partial, DateTime? FinishedAt, string? ProgramName = null,
    List<ExerciseHistorySet>? Sets = null);

/// TotalRows counts the year asked for, or every workout. Years lists the calendar years with a workout,
/// newest first, so a long history can be opened at any of them.
public record ExerciseHistoryPage(List<ExerciseHistoryRow> Rows, int Page, int Size, int TotalRows, List<int> Years);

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
    List<RepMaxRecord>? RepMaxes = null, int? PointsTotal = null,
    int? LongestHoldSeconds = null, double? LongestHoldWeightKg = null, DateOnly? LongestHoldDate = null,
    double? HeaviestHoldKg = null, int? HeaviestHoldSeconds = null, DateOnly? HeaviestHoldDate = null);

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
        var appStep = input.LoadModel == LoadModels.FullBodyweight ? Progression.DefaultStep(unit)
            : input.LoadModel is LoadModels.BodyweightContextOnly or LoadModels.RepsOnly ? 0
            : Progression.StepForEquipment(equipment, unit);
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
        // A step typed for this exercise is its own rule, so an equipment default never overrides it
        // even when the typed step happens to match the app default.
        if (input.LoadStepKg is { } own)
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

    /// The calendar day a stored UTC instant falls on for the reader, so the chart, the records and
    /// the history list name the day the lifter trained on.
    private static DateOnly LocalDay(DateTime utc, TimeZoneInfo zone)
        => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone));

    /// An absent or unknown zone reads as UTC rather than failing the whole view over a date label.
    private static TimeZoneInfo ReaderZone(string? timeZone)
        => !string.IsNullOrWhiteSpace(timeZone) && TimeZoneInfo.TryFindSystemTimeZoneById(timeZone.Trim(), out var zone)
            ? zone : TimeZoneInfo.Utc;

    // Weight basis, tracking mode and secondary muscles ride along so the details of an exercise
    // that has left the library (an archived custom one) still read its numbers the way it logged them.
    private async Task<(string Name, string Muscle, string Equipment, string Category, string LoadModel, double LoadStepKg, string LoadStepUnit, bool IsCustom, bool Archived,
        string WeightBasis, string TrackingMode, List<string> SecondaryMuscles)> Metadata(Guid id, CancellationToken ct)
    {
        var catalogRow = await db.Exercises.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        if (catalogRow != null)
            return (catalogRow.Name, catalogRow.Muscle, catalogRow.Equipment, catalogRow.Category, catalogRow.LoadModel, catalogRow.LoadStepKg, WeightUnits.Kg, false, !catalogRow.Active,
                catalogRow.WeightBasis, TrackingModes.Normalize(catalogRow.TrackingMode), SecondaryMuscles(catalogRow.Muscle, catalogRow.SecondaryMusclesJson));
        var custom = await db.CustomExercises.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        Validation.Require(custom != null, "That exercise no longer exists.", 404);
        return (custom!.Name, custom.Muscle, custom.Equipment, custom.Category, custom.LoadModel, custom.LoadStepKg, custom.LoadStepUnit, true, custom.Archived,
            custom.WeightBasis, TrackingModes.Normalize(custom.TrackingMode), SecondaryMuscles(custom.Muscle, custom.SecondaryMusclesJson));
    }

    private static List<string> SecondaryMuscles(string muscle, string json)
        => CatalogService.NormalizeMuscles(muscle, string.IsNullOrWhiteSpace(json) ? [] : Json.Read<List<string>>(json));

    private async Task<List<SessionExercise>> FinishedExerciseRows(Guid id, CancellationToken ct)
        => await FinishedExerciseRowsQuery(id).ToListAsync(ct);

    private IQueryable<SessionExercise> FinishedExerciseRowsQuery(Guid id)
        => db.SessionExercises.AsNoTracking().Where(x => x.ExerciseId == id && db.Workouts.Any(w => w.Id == x.SessionId && w.FinishedAt != null));

    private static CustomExerciseView View(CustomExercise row)
        => new(row.Id, row.Name, row.Muscle, row.Equipment, row.LoadStepKg, row.LoadModel, row.MovementPattern, row.Archived, row.CreatedAt,
            CatalogService.NormalizeMuscles(row.Muscle, string.IsNullOrWhiteSpace(row.SecondaryMusclesJson) ? [] : Json.Read<List<string>>(row.SecondaryMusclesJson)),
            row.Category, TrackingModes.Normalize(row.TrackingMode), row.WeightBasis);
}
