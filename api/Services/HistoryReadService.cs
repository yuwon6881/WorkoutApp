using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public static class HistoryReadService
{
    public static async Task<object> Get(AppDb db, DateTime? beforeAt, Guid? beforeId, int size, CancellationToken ct, bool includeTotal = true)
    {
        Validation.Require(size is > 0 and <= 100, "History page size must be between 1 and 100.");
        Validation.Require((beforeAt == null) == (beforeId == null), "Invalid history cursor.");
        var query = db.Workouts.AsNoTracking().Where(x => x.FinishedAt != null);
        int? total = beforeAt is null || includeTotal ? await query.CountAsync(ct) : null;
        if (beforeAt is { } at && beforeId is { } id)
        {
            at = HistoryCursorTime.Utc(at);
            // The redundant bound lets the index seek to the cursor.
            query = query.Where(x => x.StartedAt <= at && (x.StartedAt < at || (x.StartedAt == at && x.Id.CompareTo(id) < 0)));
        }
        // Newest start first: rows are dated and grouped into months by their start, so a workout that
        // ran past midnight (or a month end) sits with the day it began and no month heading repeats.
        var rows = await query.OrderByDescending(x => x.StartedAt).ThenByDescending(x => x.Id).Take(size + 1).WithoutSnapshots().ToListAsync(ct);
        var selected = rows.Take(size).ToList();
        var ids = selected.Select(x => x.Id).ToList();
        var totals = ids.Count == 0 ? new Dictionary<Guid, HistoryTotals>()
            : await (from set in db.Sets.AsNoTracking()
            join exercise in db.SessionExercises.AsNoTracking() on set.SessionExerciseId equals exercise.Id
            where ids.Contains(exercise.SessionId) && set.Done
            let externalVolume = !set.Warmup && set.DurationSeconds == null && set.Reps != null &&
                exercise.LoadModel == LoadModels.External && set.SystemLoadKg == null && set.WeightKg != null
            let systemVolume = !set.Warmup && set.DurationSeconds == null && set.Reps != null &&
                exercise.LoadModel == LoadModels.FullBodyweight && set.SystemLoadKg != null
            group new { set, externalVolume, systemVolume } by exercise.SessionId into groupRows
            select new
            {
                Id = groupRows.Key,
                Totals = new HistoryTotals(
                    groupRows.Count(x => !x.set.Warmup), groupRows.Count(x => x.set.Warmup),
                    groupRows.Count(x => x.externalVolume), groupRows.Count(x => x.systemVolume),
                    groupRows.Where(x => x.externalVolume).Sum(x => x.set.WeightKg * x.set.Reps),
                    groupRows.Where(x => x.systemVolume).Sum(x => x.set.SystemLoadKg * x.set.Reps))
            }).ToDictionaryAsync(x => x.Id, x => x.Totals, ct);
        var prs = await WorkoutPrReadService.Get(db, selected, ct);
        var sessions = selected.Select(row =>
        {
            var value = totals.GetValueOrDefault(row.Id);
            return new SessionView(row.Id, row.TemplateId, row.ProgramId, row.Name, row.Note, false, row.StartedAt, row.FinishedAt,
                row.Revision, [], value?.ExternalCount > 0 ? value.Volume : null, value?.Working ?? 0, value?.Warmup ?? 0,
                SystemVolumeKg: value?.SystemCount > 0 ? value.SystemVolume : null, PausedAt: row.PausedAt, PausedSeconds: row.PausedSeconds, PrCount: prs.SessionPrCounts.GetValueOrDefault(row.Id));
        }).ToList();
        var last = selected.LastOrDefault();
        var more = rows.Count > size;
        return new { total, sessions, nextBeforeAt = more ? last?.StartedAt : null, nextBeforeId = more ? last?.Id : null, summaryOnly = true };
    }

    private sealed record HistoryTotals(int Working, int Warmup, int ExternalCount, int SystemCount, double? Volume, double? SystemVolume);
}
