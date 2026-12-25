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
        var rowsForTotals = ids.Count == 0 ? []
            : await (from set in db.Sets.AsNoTracking()
            join exercise in db.SessionExercises.AsNoTracking() on set.SessionExerciseId equals exercise.Id
            where ids.Contains(exercise.SessionId) && set.Done
            select new
            {
                exercise.SessionId, exercise.LoadModel, exercise.NameSnapshot,
                set.Warmup, set.DurationSeconds, set.Reps, set.WeightKg, set.SystemLoadKg, set.ResistanceMode
            }).ToListAsync(ct);
        var totals = rowsForTotals.GroupBy(row => row.SessionId).ToDictionary(group => group.Key, group =>
        {
            var working = 0; var warmup = 0; var externalCount = 0; var systemCount = 0;
            double volume = 0; double systemVolume = 0;
            foreach (var row in group)
            {
                if (row.Warmup) { warmup++; continue; }
                working++;
                if (row.DurationSeconds is not null || row.Reps is not { } reps) continue;
                if (row.LoadModel == LoadModels.External && row.SystemLoadKg is null && row.WeightKg is { } weight
                    && !ResistanceVariant.LoadIsHelp(row.LoadModel, row.ResistanceMode, row.NameSnapshot))
                {
                    externalCount++;
                    volume += weight * reps;
                }
                else if (row.LoadModel == LoadModels.FullBodyweight && row.SystemLoadKg is { } systemLoad)
                {
                    systemCount++;
                    systemVolume += systemLoad * reps;
                }
            }
            return new HistoryTotals(working, warmup, externalCount, systemCount,
                externalCount > 0 ? volume : null, systemCount > 0 ? systemVolume : null);
        });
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
