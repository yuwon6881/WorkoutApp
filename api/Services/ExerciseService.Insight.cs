using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// Exercise details read from the per-workout summaries (`ExerciseSummaryStore`) rather than from
/// every set ever logged: lifetime totals and records are a handful of indexed reads, the chart
/// reads only its range and the History tab only its page, so a read no longer grows with the
/// sets behind the exercise.
public sealed partial class ExerciseService
{
    public const int MaxPointsPerRange = 2000;

    /// The lifetime part of the insight: totals and records, with no chart points or history rows.
    /// A tied record keeps the workout that first reached it.
    private async Task<ExerciseInsight> BuildInsight(Guid id, TimeZoneInfo zone, CancellationToken ct)
    {
        var meta = await Metadata(id, ct);
        await ExerciseSummaryStore.Refresh(db, id, ct);
        var all = db.ExerciseSessionSummaries.AsNoTracking().Where(x => x.ExerciseId == id);
        var logged = all.Where(x => x.WorkingSets > 0);
        // Records and chart points compare only summaries logged with the exercise's current load model;
        // History and session totals continue to keep workouts from earlier load models.
        var matching = logged.Where(x => x.LoadModel == meta.LoadModel);
        var totals = await all.GroupBy(x => x.ExerciseId).Select(g => new
        {
            Sessions = g.Count(x => x.WorkingSets > 0),
            Sets = g.Sum(x => x.WorkingSets),
            AllSets = g.Sum(x => x.AllSets)
        }).SingleOrDefaultAsync(ct);
        var modelTotals = await matching.GroupBy(x => x.ExerciseId).Select(g => new
        {
            Partial = g.Count(x => x.Partial),
            External = g.Max(x => x.ExternalLoadMaxKg),
            Added = g.Max(x => x.AddedLoadMaxKg),
            Assistance = g.Min(x => x.AssistanceMinKg),
            System = g.Max(x => x.SystemLoadMaxKg)
        }).SingleOrDefaultAsync(ct);
        // The record reads the same floor estimate as record badges, so a set past the 12-rep cap
        // (or at 5+ RIR) that earned a badge is also the exercise's record.
        var bestE = await Earliest(matching.Where(x => x.RecordEstimated1RmKg != null).OrderByDescending(x => x.RecordEstimated1RmKg), ct);
        var heaviest = await Earliest(matching.Where(x => x.BestLoadKg != null)
            .OrderByDescending(x => x.BestLoadKg).ThenByDescending(x => x.BestLoadReps ?? -1), ct);
        var largestSet = await Earliest(matching.Where(x => x.LargestSetVolumeKg != null).OrderByDescending(x => x.LargestSetVolumeKg), ct);
        var largestSession = await Earliest(matching.Where(x => x.VolumeKg != null).OrderByDescending(x => x.VolumeKg), ct);
        var externalHelp = meta.LoadModel == LoadModels.External && ResistanceVariant.LoadIsHelp(meta.LoadModel, ResistanceModes.External, meta.Name);
        var repsOnly = meta.LoadModel is LoadModels.RepsOnly or LoadModels.BodyweightContextOnly || externalHelp;
        var mostReps = repsOnly
            ? await Earliest(matching.Where(x => x.MaxReps != null).OrderByDescending(x => x.MaxReps), ct)
            : await Earliest(matching.Where(x => x.MaxLoadedReps != null).OrderByDescending(x => x.MaxLoadedReps), ct);
        var longestHold = await Earliest(matching.Where(x => x.LongestHoldSeconds != null)
            .OrderByDescending(x => x.LongestHoldSeconds).ThenByDescending(x => x.LongestHoldHardnessKg ?? double.MinValue), ct);
        var heaviestHold = await Earliest(matching.Where(x => x.HeaviestHoldKg != null)
            .OrderByDescending(x => x.HeaviestHoldKg).ThenByDescending(x => x.HeaviestHoldSeconds), ct);
        var last = await logged.OrderByDescending(x => x.FinishedAt).ThenByDescending(x => x.SessionId)
            .Select(x => (DateTime?)x.FinishedAt).FirstOrDefaultAsync(ct);
        // Rep maxes name a load, so they read only movements whose entered load is the load moved.
        var repMaxes = meta.LoadModel == LoadModels.External && !externalHelp ? await RepMaxes(id, meta.LoadModel, zone, ct) : [];
        var clears = await db.ExerciseHistoryClears.AsNoTracking().Where(x => x.ExerciseId == id).OrderByDescending(x => x.ClearedAt)
            .Take(10).Select(x => new ExerciseHistoryClearView(x.ClearedAt, x.RemovedSets, x.AffectedWorkouts)).ToListAsync(ct);
        DateOnly? Day(ExerciseSessionSummary? row) => row is null ? null : LocalDay(row.FinishedAt, zone);
        var rules = await LoadRuleReader.Read(db, [id], ct);
        var resolvedLoad = rules.Resolve(id, meta.LoadStepKg, meta.Equipment, meta.LoadModel, meta.LoadStepUnit);
        var sessions = totals?.Sessions ?? 0;
        return new ExerciseInsight(id, meta.Name, meta.Muscle, meta.Equipment, meta.LoadModel, resolvedLoad.StepKg,
            meta.IsCustom, meta.Archived, sessions, totals?.Sets ?? 0, totals?.AllSets ?? 0,
            bestE?.RecordEstimated1RmKg, Day(bestE), heaviest?.BestLoadKg, heaviest?.BestLoadReps, Day(heaviest),
            largestSet?.LargestSetVolumeKg, Day(largestSet), largestSession?.VolumeKg, Day(largestSession),
            repsOnly ? mostReps?.MaxReps : mostReps?.MaxLoadedReps, Day(mostReps),
            last is { } lastAt ? LocalDay(lastAt, zone) : null, (modelTotals?.Partial ?? 0) > 0, [], [], 0, sessions, sessions,
            modelTotals?.External, modelTotals?.Added, modelTotals?.Assistance, modelTotals?.System, clears,
            meta.Category, meta.WeightBasis, meta.TrackingMode, meta.SecondaryMuscles, repMaxes, null,
            longestHold?.LongestHoldSeconds, longestHold?.LongestHoldWeightKg, Day(longestHold),
            heaviestHold?.HeaviestHoldKg, heaviestHold?.HeaviestHoldSeconds, Day(heaviestHold));
    }

    /// The highest value first, then the workout that reached it first.
    private static Task<ExerciseSessionSummary?> Earliest(IOrderedQueryable<ExerciseSessionSummary> rows, CancellationToken ct)
        => rows.ThenBy(x => x.FinishedAt).ThenBy(x => x.SessionId).FirstOrDefaultAsync(ct);

    /// Each target's heaviest qualifying set across every workout; a tie at the same load and reps
    /// names the most recent set, as the rep-max list always has.
    private async Task<List<RepMaxRecord>> RepMaxes(Guid id, string loadModel, TimeZoneInfo zone, CancellationToken ct)
    {
        var matchingSessions = db.ExerciseSessionSummaries.AsNoTracking()
            .Where(s => s.ExerciseId == id && s.WorkingSets > 0 && s.LoadModel == loadModel)
            .Select(s => s.SessionId);
        var bests = new List<(Guid, RepMaxRecord)>();
        foreach (var target in ExerciseRepMaxes.Targets)
        {
            var top = await db.ExerciseSessionRepBests.AsNoTracking()
                .Where(x => x.ExerciseId == id && x.Target == target && matchingSessions.Contains(x.SessionId))
                .OrderByDescending(x => x.LoadKg).ThenByDescending(x => x.Reps).ThenByDescending(x => x.FinishedAt).ThenBy(x => x.SessionId)
                .FirstOrDefaultAsync(ct);
            if (top is not null)
                bests.Add((top.SetId, new RepMaxRecord(target, top.LoadKg, top.Reps, top.Rir, LocalDay(top.FinishedAt, zone))));
        }
        return ExerciseRepMaxes.Listed(bests);
    }

    /// The selected range's chart points and one page of history. A range holding more sessions
    /// than a chart can use is thinned across its whole span, and PointsTotal says how many it
    /// really holds. An internal reader that sums the points (trends) asks for them unthinned.
    private async Task<ExerciseInsight> Slice(ExerciseInsight lifetime, string? range, int page, int size, TimeZoneInfo zone,
        bool samplePoints, CancellationToken ct)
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
        var logged = db.ExerciseSessionSummaries.AsNoTracking().Where(x => x.ExerciseId == lifetime.Id && x.WorkingSets > 0);
        var inRangeRows = logged.Where(x => x.LoadModel == lifetime.LoadModel);
        // Local days are cut in memory; a day of margin covers every zone's offset from UTC.
        if (cutoff != DateOnly.MinValue)
        {
            var from = cutoff.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc).AddDays(-1);
            inRangeRows = inRangeRows.Where(x => x.FinishedAt >= from);
        }
        var named = inRangeRows.Join(db.Workouts.AsNoTracking(), s => s.SessionId, w => w.Id, (s, w) => new { s, w.Name });
        var rows = await named.OrderBy(x => x.s.FinishedAt).ThenBy(x => x.s.SessionId)
            .Select(x => new { x.s.SessionId, x.s.FinishedAt, x.Name, x.s.Estimated1RmKg, x.s.BestLoadKg, x.s.VolumeKg, x.s.RowReps, x.s.Partial, x.s.RowRir, x.s.LongestHoldSeconds })
            .ToListAsync(ct);
        var inRange = rows.Select(x => new ExerciseMetricPoint(LocalDay(x.FinishedAt, zone), x.SessionId, x.Name,
                x.Estimated1RmKg, x.BestLoadKg, x.VolumeKg, x.RowReps, x.Partial, x.RowRir, x.LongestHoldSeconds))
            .Where(x => x.Date >= cutoff).ToList();
        return lifetime with
        {
            Points = samplePoints ? ExerciseChartSampling.Sample(inRange, MaxPointsPerRange) : inRange,
            PointsTotal = inRange.Count,
            History = await HistoryPage(logged, lifetime.Id, page, size, zone, includeSets: false, ct),
            Page = page, Size = size
        };
    }

    /// One page of performed sets for the History tab, newest finished first, with each page's
    /// completed sets loaded in a single batch without touching chart points or lifetime records.
    public async Task<ExerciseHistoryPage> History(Guid id, int page, int size, CancellationToken ct, string? timeZone = null, int? year = null)
    {
        Validation.Require(year is null or (>= 1970 and <= 2200), "Choose a valid year.");
        await Metadata(id, ct);
        await ExerciseSummaryStore.Refresh(db, id, ct);
        var safePage = Math.Max(0, page);
        var safeSize = Math.Clamp(size, 1, 100);
        var zone = ReaderZone(timeZone);
        var logged = db.ExerciseSessionSummaries.AsNoTracking().Where(x => x.ExerciseId == id && x.WorkingSets > 0);
        var years = await HistoryYears(logged, zone, ct);
        if (year is { } chosen)
        {
            var from = YearStart(chosen, zone);
            var to = YearStart(chosen + 1, zone);
            logged = logged.Where(x => x.FinishedAt >= from && x.FinishedAt < to);
        }
        var total = await logged.CountAsync(ct);
        var rows = await HistoryPage(logged, id, safePage, safeSize, zone, includeSets: true, ct);
        return new ExerciseHistoryPage(rows, safePage, safeSize, total, years);
    }

    /// The instant a calendar year starts for the reader.
    private static DateTime YearStart(int year, TimeZoneInfo zone)
        => TimeZoneInfo.ConvertTimeToUtc(new DateTime(year, 1, 1, 0, 0, 0, DateTimeKind.Unspecified), zone);

    /// Years are grouped in UTC by the database; the newest and oldest workouts, the two that can sit
    /// alone in a year the reader's zone puts them in, are dated in that zone.
    private static async Task<List<int>> HistoryYears(IQueryable<ExerciseSessionSummary> logged, TimeZoneInfo zone, CancellationToken ct)
    {
        var groups = await logged.GroupBy(x => x.FinishedAt.Year)
            .Select(g => new { Year = g.Key, First = g.Min(x => x.FinishedAt), Last = g.Max(x => x.FinishedAt) }).ToListAsync(ct);
        return groups.SelectMany(g => new[] { LocalDay(g.First, zone).Year, LocalDay(g.Last, zone).Year })
            .Distinct().OrderDescending().ToList();
    }

    /// Newest finished first, the chart's order reversed, paged in the database. Steady-state
    /// insight reads keep includeSets false so Progress never touches the Sets table.
    private async Task<List<ExerciseHistoryRow>> HistoryPage(IQueryable<ExerciseSessionSummary> logged, Guid exerciseId, int page, int size,
        TimeZoneInfo zone, bool includeSets, CancellationToken ct)
    {
        var rows = await logged.Join(db.Workouts.AsNoTracking(), s => s.SessionId, w => w.Id, (s, w) => new { s, w })
            .OrderByDescending(x => x.s.FinishedAt).ThenByDescending(x => x.s.SessionId)
            .Skip(page * size).Take(size)
            .Select(x => new { x.s.SessionId, x.w.Name, x.s.FinishedAt, x.s.WorkingSets, x.s.VolumeKg, x.s.Partial, x.w.ProgramId, x.w.ProgramNameSnapshot })
            .ToListAsync(ct);
        var programIds = rows.Where(x => x.ProgramId != null).Select(x => x.ProgramId!.Value).Distinct().ToList();
        var programNames = programIds.Count == 0 ? new Dictionary<Guid, string>() : await db.Programs.AsNoTracking()
            .Where(program => programIds.Contains(program.Id))
            .Select(program => new { program.Id, program.Name })
            .ToDictionaryAsync(program => program.Id, program => program.Name, ct);
        Dictionary<Guid, List<ExerciseHistorySet>>? setsBySession = null;
        if (includeSets)
        {
            var sessionIds = rows.Select(x => x.SessionId).Distinct().ToList();
            setsBySession = sessionIds.Count == 0
                ? new Dictionary<Guid, List<ExerciseHistorySet>>()
                : (await db.SessionExercises.AsNoTracking()
                    .Where(exercise => exercise.ExerciseId == exerciseId && sessionIds.Contains(exercise.SessionId))
                    .Join(db.Sets.AsNoTracking().Where(set => set.Done),
                        exercise => exercise.Id, set => set.SessionExerciseId,
                        (exercise, set) => new
                        {
                            exercise.SessionId,
                            ExercisePosition = exercise.Position,
                            SetPosition = set.Position,
                            set.Id,
                            set.WeightKg,
                            set.Reps,
                            set.DurationSeconds,
                            set.Rpe,
                            set.Rir,
                            set.Warmup,
                            set.ResistanceMode
                        })
                    .OrderBy(x => x.ExercisePosition).ThenBy(x => x.SetPosition).ThenBy(x => x.Id)
                    .ToListAsync(ct))
                    .GroupBy(x => x.SessionId)
                    .ToDictionary(g => g.Key, g => g.Select(x => new ExerciseHistorySet(
                        x.Id, x.WeightKg, x.Reps, x.DurationSeconds, x.Rpe, x.Rir, x.Warmup, x.ResistanceMode)).ToList());
        }
        return rows.Select(x => new ExerciseHistoryRow(x.SessionId, x.Name, LocalDay(x.FinishedAt, zone), x.WorkingSets, x.VolumeKg, x.Partial,
            x.FinishedAt, x.ProgramId is { } programId
                ? programNames.GetValueOrDefault(programId, x.ProgramNameSnapshot ?? "Program unavailable")
                : x.ProgramNameSnapshot,
            setsBySession is null ? null : setsBySession.GetValueOrDefault(x.SessionId, []))).ToList();
    }
}
