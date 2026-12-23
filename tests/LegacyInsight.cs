using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;

namespace Workout.Tests;

/// The exercise insight as it was calculated before summaries: every finished row, workout and set
/// of the exercise read and folded on each request. Kept only as the test oracle the summary-backed
/// insight must match.
internal static class LegacyInsight
{
    public sealed record Result(ExerciseInsight Lifetime, List<ExerciseMetricPoint> Points, List<ExerciseHistoryRow> History);

    private sealed record Row(Guid Id, Guid SessionId, string LoadModel, string PrescriptionJson);

    public static async Task<Result> Build(AppDb db, Guid id, TimeZoneInfo zone)
    {
        DateOnly Day(DateTime utc) => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone));
        var exercise = await db.Exercises.AsNoTracking().SingleAsync(x => x.Id == id);
        var rows = await db.SessionExercises.AsNoTracking()
            .Where(x => x.ExerciseId == id && db.Workouts.Any(w => w.Id == x.SessionId && w.FinishedAt != null))
            .Select(r => new Row(r.Id, r.SessionId, r.LoadModel, r.PrescriptionJson)).ToListAsync();
        var sessionIds = rows.Select(x => x.SessionId).Distinct().ToList();
        var sessions = await db.Workouts.AsNoTracking().Where(x => sessionIds.Contains(x.Id)).ToDictionaryAsync(x => x.Id);
        var rowIds = rows.Select(x => x.Id).ToList();
        var allSets = await db.Sets.AsNoTracking().Where(x => rowIds.Contains(x.SessionExerciseId)).ToListAsync();
        var byExercise = rows.ToDictionary(x => x.Id);
        var sets = allSets.Where(x => x.Done && !x.Warmup)
            .OrderBy(x => sessions[byExercise[x.SessionExerciseId].SessionId].FinishedAt)
            .ThenBy(x => byExercise[x.SessionExerciseId].SessionId).ThenBy(x => x.SessionExerciseId).ThenBy(x => x.Position)
            .ToList();
        double? Load(CompletedSet set) => LoadModels.ComparableLoad(byExercise[set.SessionExerciseId].LoadModel, set.WeightKg, set.SystemLoadKg);
        var techniques = rows.ToDictionary(x => x.Id, x => SetTechniques.ByPosition(x.PrescriptionJson));
        var strengthSets = sets.Where(x => x.DurationSeconds is null && SetTechniques.IsStrengthEvidence(techniques[x.SessionExerciseId], x.Position)).ToList();
        var strengthIds = strengthSets.Select(x => x.Id).ToHashSet();
        var setsBySession = sets.ToLookup(x => byExercise[x.SessionExerciseId].SessionId);
        var records = new List<(Guid SessionId, DateOnly Date, string Name, double? E1rm, double? Record, double? Load, double? Volume, int? Reps, bool Partial, string? Rir)>();
        foreach (var group in rows.GroupBy(x => x.SessionId))
        {
            var session = sessions[group.Key];
            var groupSets = setsBySession[group.Key].ToList();
            if (groupSets.Count == 0) continue;
            var partial = groupSets.Any(x => x.DurationSeconds is null && byExercise[x.SessionExerciseId].LoadModel is LoadModels.External or LoadModels.FullBodyweight
                && Load(x) is null);
            var volume = groupSets.Where(x => x.DurationSeconds is null).Select(x => (Load: Load(x), x.Reps)).Where(x => x.Load is not null && x.Reps is not null)
                .Select(x => x.Load!.Value * x.Reps!.Value).ToList();
            var groupStrength = groupSets.Where(x => strengthIds.Contains(x.Id)).ToList();
            var estimates = groupStrength.Select(x => Progression.Estimate1Rm(Load(x), x.Reps, x.Rpe, x.Rir)).Where(x => x is not null).Select(x => x!.Value).ToList();
            var floors = groupStrength.Select(x => Progression.PrEstimate1Rm(Load(x), x.Reps, x.Rpe, x.Rir)).OfType<double>().ToList();
            var best = groupStrength.Where(x => Load(x) is not null).OrderByDescending(Load).ThenByDescending(x => x.Reps).FirstOrDefault();
            var rep = best ?? groupStrength.Where(x => x.Reps is not null).OrderByDescending(x => x.Reps).FirstOrDefault();
            records.Add((group.Key, Day(session.FinishedAt!.Value), session.Name,
                estimates.Count == 0 ? null : estimates.Max(), floors.Count == 0 ? null : floors.Max(), best == null ? null : Load(best),
                volume.Count == 0 ? null : volume.Sum(), rep?.Reps, partial,
                rep is null ? null : ExerciseRepMaxes.ReserveText(rep.Rir, rep.Rpe)));
        }
        var chronological = records.OrderBy(x => sessions[x.SessionId].FinishedAt).ThenBy(x => x.SessionId).ToList();
        var history = Enumerable.Reverse(chronological).ToList();
        var historyRows = history.Select(x => new ExerciseHistoryRow(x.SessionId, x.Name, x.Date,
            setsBySession[x.SessionId].Count(), x.Volume, x.Partial, sessions[x.SessionId].FinishedAt,
            sessions[x.SessionId].ProgramNameSnapshot)).ToList();
        var bestE = chronological.Where(x => x.Record is not null).OrderByDescending(x => x.Record).FirstOrDefault();
        var heavy = chronological.Where(x => x.Load is not null).OrderByDescending(x => x.Load).FirstOrDefault();
        var heaviestSet = strengthSets.Where(x => Load(x) is not null).OrderByDescending(Load).ThenByDescending(x => x.Reps).FirstOrDefault();
        DateOnly SetDay(CompletedSet set) => Day(sessions[byExercise[set.SessionExerciseId].SessionId].FinishedAt!.Value);
        var setRecords = strengthSets.Select(x => (Set: x, Load: Load(x))).Where(x => x.Load is not null && x.Set.Reps is not null).ToList();
        var largestSet = setRecords.OrderByDescending(x => x.Load!.Value * x.Set.Reps!.Value).FirstOrDefault();
        var largestSession = chronological.Where(x => x.Volume is not null).OrderByDescending(x => x.Volume).FirstOrDefault();
        var repsSet = exercise.LoadModel is LoadModels.RepsOnly or LoadModels.BodyweightContextOnly
            ? strengthSets.Where(x => x.Reps is > 0).OrderByDescending(x => x.Reps).FirstOrDefault()
            : setRecords.OrderByDescending(x => x.Set.Reps).Select(x => x.Set).FirstOrDefault();
        var last = history.FirstOrDefault();
        // Timed sets by date, so the first of equals is the one that got there first.
        var holds = sets.Where(x => x.DurationSeconds is > 0 && SetTechniques.IsStrengthEvidence(techniques[x.SessionExerciseId], x.Position)).ToList();
        double Harder(CompletedSet set) => byExercise[set.SessionExerciseId].LoadModel == LoadModels.RepsOnly ? 0
            : set.WeightKg is not { } kg ? double.MinValue : set.ResistanceMode == ResistanceModes.Assistance ? -kg : kg;
        var longestHold = holds.OrderByDescending(x => x.DurationSeconds).ThenByDescending(Harder).FirstOrDefault();
        var heaviestHold = holds.Where(x => x.WeightKg > 0 && x.ResistanceMode != ResistanceModes.Assistance && byExercise[x.SessionExerciseId].LoadModel != LoadModels.RepsOnly)
            .OrderByDescending(x => x.WeightKg).ThenByDescending(x => x.DurationSeconds).FirstOrDefault();
        var points = chronological.Select(x => new ExerciseMetricPoint(x.Date, x.SessionId, x.Name, x.E1rm, x.Load, x.Volume, x.Reps, x.Partial, x.Rir,
            holds.Where(hold => byExercise[hold.SessionExerciseId].SessionId == x.SessionId).Max(hold => hold.DurationSeconds))).ToList();
        var repMaxes = exercise.LoadModel == LoadModels.External
            ? ExerciseRepMaxes.From(setRecords.Select(x => (x.Set.Id, x.Set.Reps, x.Set.Rir, x.Set.Rpe, x.Load!.Value, SetDay(x.Set))))
            : [];
        var externalLoads = strengthSets.Where(x => byExercise[x.SessionExerciseId].LoadModel == LoadModels.External && x.WeightKg is not null).Select(x => x.WeightKg!.Value).ToList();
        var bodyweightSets = strengthSets.Where(x => byExercise[x.SessionExerciseId].LoadModel == LoadModels.FullBodyweight).ToList();
        var addedLoads = bodyweightSets.Where(x => x.ResistanceMode == ResistanceModes.Added && x.WeightKg is not null).Select(x => x.WeightKg!.Value).ToList();
        var assistanceLoads = bodyweightSets.Where(x => x.ResistanceMode == ResistanceModes.Assistance && x.WeightKg is not null).Select(x => x.WeightKg!.Value).ToList();
        var systemLoads = bodyweightSets.Where(x => x.SystemLoadKg is not null).Select(x => x.SystemLoadKg!.Value).ToList();
        var lifetime = new ExerciseInsight(id, exercise.Name, exercise.Muscle, exercise.Equipment, exercise.LoadModel, exercise.LoadStepKg,
            false, !exercise.Active, records.Count, sets.Count, allSets.Count,
            bestE.Record, bestE.Record is null ? null : bestE.Date, heavy.Load, heaviestSet?.Reps,
            heaviestSet is null ? null : SetDay(heaviestSet),
            largestSet.Load is null ? null : largestSet.Load.Value * largestSet.Set.Reps!.Value,
            largestSet.Load is null ? null : SetDay(largestSet.Set), largestSession.Volume,
            largestSession.Volume is null ? null : largestSession.Date,
            repsSet?.Reps, repsSet is null ? null : SetDay(repsSet),
            last.Date == default ? null : last.Date, records.Any(x => x.Partial), [], [], 0, 0, historyRows.Count,
            externalLoads.Count == 0 ? null : externalLoads.Max(),
            addedLoads.Count == 0 ? null : addedLoads.Max(),
            assistanceLoads.Count == 0 ? null : assistanceLoads.Min(),
            systemLoads.Count == 0 ? null : systemLoads.Max(), [],
            exercise.Category, exercise.WeightBasis, TrackingModes.Normalize(exercise.TrackingMode),
            CatalogService.NormalizeMuscles(exercise.Muscle, string.IsNullOrWhiteSpace(exercise.SecondaryMusclesJson) ? [] : Json.Read<List<string>>(exercise.SecondaryMusclesJson)),
            repMaxes, null, longestHold?.DurationSeconds, longestHold?.WeightKg, longestHold is null ? null : SetDay(longestHold),
            heaviestHold?.WeightKg, heaviestHold?.DurationSeconds, heaviestHold is null ? null : SetDay(heaviestHold));
        return new Result(lifetime, points, historyRows);
    }
}
