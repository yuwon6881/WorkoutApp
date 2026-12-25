using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// One week or calendar month of an exercise's finished sessions. Values the sessions did not
/// record stay null; Partial marks a period with a set whose load was unknown.
public sealed record PersonalTrendPeriod(DateOnly Start, int Sessions, double? BestEstimated1RmKg, double? VolumeKg, bool Partial);

public sealed record PersonalExerciseTrend(Guid ExerciseId, string Name, string LoadModel, int Sessions,
    double? FirstEstimated1RmKg, double? LastEstimated1RmKg, double? BestEstimated1RmKg, DateOnly? BestEstimated1RmDate,
    double? VolumeKg, bool PartialVolume, List<PersonalTrendPeriod> Periods);

public sealed record PersonalTrends(string Range, string Bucket, DateOnly From, DateOnly To,
    List<PersonalExerciseTrend> Exercises, MuscleBalanceView Muscles);

/// Longer-range trends for the personal API and Ask AI, assembled from the app's own reads: each exercise
/// from its cached whole-history insight (the chart the app draws) and muscle balance from
/// MuscleBalanceService, so no figure is computed a second way.
public sealed class PersonalTrendsService(AppDb db, ExerciseService exercises, MuscleBalanceService balance)
{
    public const int DefaultExercises = 8;
    public const int MaxExercises = 10;

    public async Task<PersonalTrends> Get(string? range, string? timeZone, IReadOnlyList<Guid>? exerciseIds, CancellationToken ct,
        int mostTrained = DefaultExercises)
    {
        var value = string.IsNullOrWhiteSpace(range) ? "6m" : range.Trim();
        Validation.Require(value is "6m" or "1y" or "all", "Choose a trend range of 6m, 1y, or all.");
        Validation.Require(!string.IsNullOrWhiteSpace(timeZone) && TimeZoneInfo.TryFindSystemTimeZoneById(timeZone!.Trim(), out _),
            "A valid IANA time zone is required.");
        var requested = (exerciseIds ?? []).Distinct().ToList();
        Validation.Require(requested.Count <= MaxExercises, $"Ask for at most {MaxExercises} exercises at a time.");
        var muscles = await balance.Balance(value, timeZone, ct);
        var ids = requested.Count > 0 ? requested : await MostTrained(muscles.From, mostTrained, ct);
        var bucket = value == "6m" ? "week" : "month";
        var trends = new List<PersonalExerciseTrend>(ids.Count);
        foreach (var id in ids)
        {
            // Every session in the range, unthinned, so period counts and volume sums stay exact;
            // the trend returns per-period totals, so its own response stays bounded.
            var insight = await exercises.Insight(id, value, 0, 1, ct, timeZone, samplePoints: false);
            trends.Add(Trend(insight, bucket));
        }
        return new PersonalTrends(value, bucket, muscles.From, muscles.To,
            trends.OrderByDescending(trend => trend.Sessions).ThenBy(trend => trend.Name).ToList(), muscles);
    }

    /// The library exercises with the most finished sessions since the range began. One that was planned and left undone
    /// was not trained in that session.
    private async Task<List<Guid>> MostTrained(DateOnly from, int count, CancellationToken ct)
    {
        var since = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc).AddDays(-1);
        return await db.SessionExercises.AsNoTracking()
            .Where(row => row.ExerciseId != null && db.Workouts.Any(workout => workout.Id == row.SessionId &&
                workout.FinishedAt != null && workout.FinishedAt >= since) &&
                db.Sets.Any(set => set.SessionExerciseId == row.Id && set.Done && !set.Warmup))
            .GroupBy(row => row.ExerciseId!.Value)
            .Select(group => new { Id = group.Key, Sessions = group.Select(row => row.SessionId).Distinct().Count() })
            .OrderByDescending(row => row.Sessions).ThenBy(row => row.Id)
            .Take(count).Select(row => row.Id).ToListAsync(ct);
    }

    private static PersonalExerciseTrend Trend(ExerciseInsight insight, string bucket)
    {
        var points = insight.Points;
        var estimates = points.Where(point => point.Estimated1RmKg is not null).ToList();
        var best = estimates.OrderByDescending(point => point.Estimated1RmKg).ThenBy(point => point.Date).FirstOrDefault();
        var periods = points.GroupBy(point => PeriodStart(point.Date, bucket)).OrderBy(group => group.Key)
            .Select(group => new PersonalTrendPeriod(group.Key, group.Select(point => point.SessionId).Distinct().Count(),
                group.Max(point => point.Estimated1RmKg), Sum(group.Select(point => point.VolumeKg)), group.Any(point => point.Partial)))
            .ToList();
        return new PersonalExerciseTrend(insight.Id, insight.Name, insight.LoadModel, points.Select(point => point.SessionId).Distinct().Count(),
            estimates.FirstOrDefault()?.Estimated1RmKg, estimates.LastOrDefault()?.Estimated1RmKg, best?.Estimated1RmKg, best?.Date,
            Sum(points.Select(point => point.VolumeKg)), points.Any(point => point.Partial), periods);
    }

    /// Unknown volume is left out of the sum, and a period with none known stays null rather than zero.
    private static double? Sum(IEnumerable<double?> values)
    {
        var known = values.Where(value => value is not null).Select(value => value!.Value).ToList();
        return known.Count == 0 ? null : known.Sum();
    }

    private static DateOnly PeriodStart(DateOnly date, string bucket)
        => bucket == "week" ? date.AddDays(-(((int)date.DayOfWeek + 6) % 7)) : new DateOnly(date.Year, date.Month, 1);
}
