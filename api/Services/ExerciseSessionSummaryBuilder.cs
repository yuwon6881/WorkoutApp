using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// The per-workout figures behind an exercise's chart, history row and records, worked out from
/// its completed sets. It is the calculation the insight once repeated over every set on every
/// read; it now runs once per workout, when that workout changes. Bump `Version` whenever a
/// figure here is calculated differently, so stored summaries are rebuilt before they are read.
internal static class ExerciseSessionSummaryBuilder
{
    // Version 2: records read the PR floor estimate (RecordEstimated1RmKg). Version 3: longest and heaviest hold.
    // Version 4: stores LoadModel and excludes external assisted machines from volume, 1RM, heaviest load, and rep maxes.
    public const int Version = 4;

    public sealed record Row(Guid Id, Guid SessionId, Guid ExerciseId, string Name, string LoadModel, string PrescriptionJson);

    public sealed record Set(
        Guid Id, Guid SessionExerciseId, bool Done, bool Warmup, int? DurationSeconds, int Position,
        double? WeightKg, double? SystemLoadKg, int? Reps, double? Rpe, string? Rir, string ResistanceMode);

    public sealed record Result(ExerciseSessionSummary Summary, List<ExerciseSessionRepBest> RepBests);

    /// One workout's rows of one exercise (an exercise done twice in a workout has two) and every
    /// set those rows hold, logged or not.
    public static Result Build(Guid userId, Guid exerciseId, Guid sessionId, DateTime finishedAt,
        IReadOnlyList<Row> rows, IReadOnlyList<Set> allSets)
    {
        var byRow = rows.ToDictionary(x => x.Id);
        var techniques = rows.ToDictionary(x => x.Id, x => SetTechniques.ByPosition(x.PrescriptionJson));
        bool IsExternalHelp(Set set)
        {
            var row = byRow[set.SessionExerciseId];
            return row.LoadModel == LoadModels.External && ResistanceVariant.LoadIsHelp(row.LoadModel, set.ResistanceMode, row.Name);
        }
        double? Load(Set set) => IsExternalHelp(set) ? null : LoadModels.ComparableLoad(byRow[set.SessionExerciseId].LoadModel, set.WeightKg, set.SystemLoadKg);
        // Row then position: ties below resolve to the set logged first, on every rebuild.
        var sets = allSets.Where(x => x.Done && !x.Warmup).OrderBy(x => x.SessionExerciseId).ThenBy(x => x.Position).ToList();
        // Technique sets (partials, myo-reps, drop sets) count as work and volume, but their load
        // and reps are not straight-set strength, so estimates and records read straight sets only.
        var straight = sets.Where(x => SetTechniques.IsStrengthEvidence(techniques[x.SessionExerciseId], x.Position)).ToList();
        var strength = straight.Where(x => x.DurationSeconds is null).ToList();
        var holds = straight.Where(x => x.DurationSeconds is not null).Select(x => new Hold(x.DurationSeconds!.Value, x.WeightKg,
            byRow[x.SessionExerciseId].LoadModel, x.ResistanceMode, byRow[x.SessionExerciseId].Name)).ToList();
        var longest = HoldRecords.Longest(holds);
        var heaviest = HoldRecords.Heaviest(holds);
        var partial = sets.Any(x => x.DurationSeconds is null && !IsExternalHelp(x)
            && byRow[x.SessionExerciseId].LoadModel is LoadModels.External or LoadModels.FullBodyweight && Load(x) is null);
        var volumes = sets.Where(x => x.DurationSeconds is null).Select(x => (Load: Load(x), x.Reps))
            .Where(x => x.Load is not null && x.Reps is not null).Select(x => x.Load!.Value * x.Reps!.Value).ToList();
        // The same optional-effort estimate as session records and %1RM loads, so an unrated set counts here too.
        var estimates = strength.Select(x => Progression.Estimate1Rm(Load(x), x.Reps, x.Rpe, x.Rir)).OfType<double>().ToList();
        var best = strength.Where(x => Load(x) is not null).OrderByDescending(Load).ThenByDescending(x => x.Reps).FirstOrDefault();
        // The row reads as one set: the heaviest load with its own reps, never reps from a lighter
        // back-off set. Only a session with no load to show falls back to its most reps.
        var rowSet = best ?? strength.Where(x => x.Reps is not null).OrderByDescending(x => x.Reps).FirstOrDefault();
        var loaded = strength.Where(x => Load(x) is not null && x.Reps is not null).ToList();
        var bodyweight = strength.Where(x => byRow[x.SessionExerciseId].LoadModel == LoadModels.FullBodyweight).ToList();
        var summary = new ExerciseSessionSummary
        {
            UserId = userId, ExerciseId = exerciseId, SessionId = sessionId, FinishedAt = finishedAt, Version = Version,
            LoadModel = rows[0].LoadModel,
            WorkingSets = sets.Count,
            AllSets = allSets.Count,
            Estimated1RmKg = Max(estimates),
            RecordEstimated1RmKg = Max(strength.Select(x => Progression.PrEstimate1Rm(Load(x), x.Reps, x.Rpe, x.Rir)).OfType<double>()),
            BestLoadKg = best is null ? null : Load(best),
            BestLoadReps = best?.Reps,
            RowReps = rowSet?.Reps,
            // The effort behind the row's own set, since it is what separates two rows that read the same load and reps.
            RowRir = rowSet is null ? null : ExerciseRepMaxes.ReserveText(rowSet.Rir, rowSet.Rpe),
            VolumeKg = volumes.Count == 0 ? null : volumes.Sum(),
            Partial = partial,
            LargestSetVolumeKg = Max(loaded.Select(x => Load(x)!.Value * x.Reps!.Value)),
            MaxReps = MaxInt(strength.Where(x => x.Reps is > 0).Select(x => x.Reps!.Value)),
            MaxLoadedReps = MaxInt(loaded.Select(x => x.Reps!.Value)),
            ExternalLoadMaxKg = Max(strength.Where(x => byRow[x.SessionExerciseId].LoadModel == LoadModels.External && !IsExternalHelp(x))
                .Select(x => x.WeightKg).OfType<double>()),
            AddedLoadMaxKg = Max(bodyweight.Where(x => x.ResistanceMode == ResistanceModes.Added).Select(x => x.WeightKg).OfType<double>()),
            AssistanceMinKg = Min(bodyweight.Where(x => x.ResistanceMode == ResistanceModes.Assistance)
                .Concat(strength.Where(IsExternalHelp))
                .Select(x => x.WeightKg).OfType<double>()),
            SystemLoadMaxKg = Max(bodyweight.Select(x => x.SystemLoadKg).OfType<double>()),
            LongestHoldSeconds = longest?.Seconds,
            LongestHoldWeightKg = longest?.WeightKg,
            LongestHoldHardnessKg = longest is { } hold ? HoldRecords.Hardness(hold) : null,
            HeaviestHoldKg = heaviest?.WeightKg,
            HeaviestHoldSeconds = heaviest?.Seconds
        };
        var repBests = new List<ExerciseSessionRepBest>();
        var candidates = loaded.Where(x => Load(x) > 0 && x.Reps > 0 && ExerciseRepMaxes.CloseToFailure(x.Rir, x.Rpe)).ToList();
        foreach (var target in ExerciseRepMaxes.Targets)
        {
            var top = candidates.Where(x => x.Reps >= target).OrderByDescending(Load).ThenByDescending(x => x.Reps).FirstOrDefault();
            if (top is null) continue;
            repBests.Add(new ExerciseSessionRepBest
            {
                UserId = userId, ExerciseId = exerciseId, SessionId = sessionId, Target = target, FinishedAt = finishedAt,
                SetId = top.Id, LoadKg = Load(top)!.Value, Reps = top.Reps!.Value, Rir = ExerciseRepMaxes.ReserveText(top.Rir, top.Rpe)
            });
        }
        return new Result(summary, repBests);
    }

    private static double? Max(IEnumerable<double> values)
    {
        var list = values.ToList();
        return list.Count == 0 ? null : list.Max();
    }

    private static double? Min(IEnumerable<double> values)
    {
        var list = values.ToList();
        return list.Count == 0 ? null : list.Min();
    }

    private static int? MaxInt(IEnumerable<int> values)
    {
        var list = values.ToList();
        return list.Count == 0 ? null : list.Max();
    }
}
