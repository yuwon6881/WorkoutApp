using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public record MuscleContribution(Guid? ExerciseId, string Name, double Sets);

public record MuscleBalanceRow(string Muscle, double Sets, double PrimarySets, double SecondarySets,
    int Sessions, DateOnly? LastTrainedDate, List<MuscleContribution>? Contributions = null);

public record MuscleBalanceView(string Range, DateOnly From, DateOnly To, double Weeks,
    int Sessions, double TotalSets, List<MuscleBalanceRow> Muscles,
    double UnattributedSets, List<string> UnattributedExamples);

public sealed class MuscleBalanceService(AppDb db, CatalogService catalog, IMemoryCache cache)
{
    /// Days in each range; null for "all", which runs from the first finished workout.
    public static readonly IReadOnlyList<(string Range, int? Days)> Ranges =
        [("1w", 7), ("1m", 30), ("3m", 91), ("6m", 182), ("1y", 365), ("all", null)];

    public async Task<MuscleBalanceView> Balance(string? range, string? timeZone, CancellationToken ct)
    {
        var (rangeValue, fixedDays) = ParseRange(range);
        Validation.Require(!string.IsNullOrWhiteSpace(timeZone), "A valid time zone is required.", 400);
        if (!TimeZoneInfo.TryFindSystemTimeZoneById(timeZone!.Trim(), out var zone))
            throw new DomainException("Unknown or unsupported time zone.", 400);

        var todayLocal = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, zone));
        // "all" starts at the first finished workout, so its weekly average covers only trained time.
        var firstFinished = fixedDays is null
            ? await db.Workouts.AsNoTracking().Where(w => w.FinishedAt != null).MinAsync(w => w.FinishedAt, ct)
            : null;
        var days = fixedDays ?? (firstFinished is { } first ? Math.Max(1, todayLocal.DayNumber - LocalDate(first, zone).DayNumber + 1) : 1);
        var weeks = days / 7d;
        var from = todayLocal.AddDays(-(days - 1));
        var to = todayLocal;
        var startUtc = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc).AddDays(-1);
        var endUtc = to.AddDays(2).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var userId = db.CurrentUser!.Value;

        // Only finished history and custom-exercise muscles feed the balance; both bump their
        // generation in the same transaction as the change, so one keyed read replaces table scans.
        var generation = await db.ResourceGenerations.AsNoTracking().Where(x => x.UserId == userId)
            .Select(x => new { x.History, x.CustomExercises }).SingleOrDefaultAsync(ct);
        var cacheKey = $"workout:muscle-balance:{userId:N}:{rangeValue}:{timeZone.Trim()}:{todayLocal:yyyy-MM-dd}:" +
            $"{generation?.History ?? 0}:{generation?.CustomExercises ?? 0}";
        if (cache.TryGetValue<MuscleBalanceView>(cacheKey, out var cached) && cached is not null) return cached;

        // Fetch finished sessions with padded UTC bounds, then apply the user's local date window.
        var candidateSessions = await db.Workouts.AsNoTracking().Where(w => w.FinishedAt != null &&
            w.FinishedAt >= startUtc && w.FinishedAt < endUtc).WithoutSnapshots().ToListAsync(ct);
        var sessions = candidateSessions.Where(session =>
        {
            var localDate = LocalDate(session.FinishedAt!.Value, zone);
            return localDate >= from && localDate <= to;
        }).ToList();

        var sessionById = sessions.ToDictionary(session => session.Id);
        var accumulators = MuscleRegions.All.ToDictionary(region => region, _ => new MuscleAccumulator(), StringComparer.Ordinal);
        var unattributedExamples = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var unattributedSets = 0;
        var totalSets = 0;
        var profiles = new Dictionary<Guid, (string Primary, List<string> Secondary)>();
        var profilesRead = new HashSet<Guid>();

        // Long ranges read their sets one bounded batch of workouts at a time; the totals only add up.
        foreach (var batch in sessions.Select(session => session.Id).Chunk(128))
        {
            var exercises = await db.SessionExercises.AsNoTracking().Where(exercise => batch.Contains(exercise.SessionId)).WithoutSnapshots().ToListAsync(ct);
            var exerciseIds = exercises.Select(exercise => exercise.Id).ToList();
            var sets = exerciseIds.Count == 0
                ? []
                : await db.Sets.AsNoTracking().Where(set => exerciseIds.Contains(set.SessionExerciseId) && set.Done && !set.Warmup)
                    .WithoutSnapshots().ToListAsync(ct);
            var missingProfiles = exercises.Where(exercise => exercise.ExerciseId is { } id && profilesRead.Add(id))
                .Select(exercise => exercise.ExerciseId!.Value).ToList();
            if (missingProfiles.Count > 0)
                foreach (var (id, profile) in await catalog.MuscleProfilesFor(missingProfiles, ct)) profiles[id] = profile;
            var exerciseById = exercises.ToDictionary(exercise => exercise.Id);
            totalSets += sets.Count;

            foreach (var set in sets)
            {
                var exercise = exerciseById[set.SessionExerciseId];
                profiles.TryGetValue(exercise.ExerciseId ?? Guid.Empty, out var profile);
                var hasProfile = exercise.ExerciseId is not null && profiles.ContainsKey(exercise.ExerciseId.Value);
                var credits = MuscleAttribution.For(exercise.NameSnapshot, hasProfile ? profile.Primary : null,
                    hasProfile ? profile.Secondary : null);
                if (credits.Count == 0)
                {
                    unattributedSets++;
                    if (!string.IsNullOrWhiteSpace(exercise.NameSnapshot)) unattributedExamples.Add(exercise.NameSnapshot.Trim());
                    continue;
                }

                var primaryRegions = MuscleAttribution.PrimaryFor(exercise.NameSnapshot, hasProfile ? profile.Primary : null)
                    .Select(credit => credit.Region).ToHashSet(StringComparer.Ordinal);
                var session = sessionById[exercise.SessionId];
                var trainedDate = LocalDate(session.FinishedAt!.Value, zone);
                foreach (var credit in credits)
                {
                    var accumulator = accumulators[credit.Region];
                    accumulator.Sets += credit.Weight;
                    var key = (exercise.ExerciseId, exercise.ExerciseId is null ? exercise.NameSnapshot : "");
                    if (accumulator.Contributions.TryGetValue(key, out var lift))
                        accumulator.Contributions[key] = lift with { Sets = lift.Sets + credit.Weight };
                    else
                        accumulator.Contributions[key] = new MuscleContribution(exercise.ExerciseId, exercise.NameSnapshot, credit.Weight);
                    if (primaryRegions.Contains(credit.Region)) accumulator.PrimarySets += credit.Weight;
                    else accumulator.SecondarySets += credit.Weight;
                    accumulator.Sessions.Add(session.Id);
                    if (accumulator.LastTrainedDate is null || trainedDate > accumulator.LastTrainedDate)
                        accumulator.LastTrainedDate = trainedDate;
                }
            }
        }

        var muscles = MuscleRegions.All.Select(region =>
        {
            var item = accumulators[region];
            return new MuscleBalanceRow(region, item.Sets, item.PrimarySets, item.SecondarySets,
                item.Sessions.Count, item.LastTrainedDate, item.Contributions.Values
                    .OrderByDescending(lift => lift.Sets).ThenBy(lift => lift.Name).ToList());
        }).ToList();
        var result = new MuscleBalanceView(rangeValue, from, to, weeks, sessions.Count, totalSets,
            muscles, unattributedSets, unattributedExamples.OrderBy(name => name, StringComparer.OrdinalIgnoreCase).Take(5).ToList());
        cache.Set(cacheKey, result, new MemoryCacheEntryOptions
        {
            Size = 1,
            AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30)
        });
        return result;
    }

    private static (string Range, int? Days) ParseRange(string? range)
    {
        var value = string.IsNullOrWhiteSpace(range) ? "1w" : range.Trim();
        var index = Ranges.ToList().FindIndex(known => known.Range == value);
        return index >= 0 ? Ranges[index] : throw new DomainException("Choose a muscle range of 1w, 1m, 3m, 6m, 1y, or all.", 400);
    }

    private static DateOnly LocalDate(DateTime utc, TimeZoneInfo zone)
    {
        var timestamp = DateTime.SpecifyKind(utc, DateTimeKind.Utc);
        return DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(timestamp, zone));
    }

    private sealed class MuscleAccumulator
    {
        public double Sets { get; set; }
        public double PrimarySets { get; set; }
        public double SecondarySets { get; set; }
        public HashSet<Guid> Sessions { get; } = [];
        public DateOnly? LastTrainedDate { get; set; }
        public Dictionary<(Guid?, string), MuscleContribution> Contributions { get; } = [];
    }
}
