using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed partial class ExerciseService
{
    private static readonly object InsightCacheGate = new();
    private sealed class CachedInsight
    {
        public SemaphoreSlim Gate { get; } = new(1, 1);
        public ExerciseInsight? Value { get; set; }
    }

    public async Task<ExerciseInsight> Insight(Guid id, string? range, int page, int size, CancellationToken ct, string? timeZone = null,
        bool samplePoints = true)
    {
        Validation.Require(page >= 0 && size is > 0 and <= 100, "Invalid exercise history page.");
        var zone = ReaderZone(timeZone);
        if (cache is null) return await Slice(await BuildInsight(id, zone, ct), range, page, size, zone, samplePoints, ct);
        // Metadata authorization is current even when the numerical result can be reused.
        await Metadata(id, ct);
        var revision = await db.ResourceGenerations.AsNoTracking().SingleOrDefaultAsync(ct) ?? new ResourceGeneration();
        // The whole-history figures are shared by every range and page, so switching either
        // reuses them; the range and page are read from the summaries. Dates are cut in the
        // reader's zone, so the zone is part of what is reused.
        var source = $"exercise-insight:v7:{db.CurrentUser}:{id}:{zone.Id}:{revision.History}:{revision.Progress}:{revision.CustomExercises}:{revision.ExerciseLoads}:{revision.Programs}";
        var view = $"{source}:{LocalDay(DateTime.UtcNow, zone):yyyyMMdd}:{range}:{page}:{size}:{samplePoints}";
        return await Cached(view, async () => await Slice(await Cached(source, () => BuildInsight(id, zone, ct), ct), range, page, size, zone, samplePoints, ct), ct);
    }

    private async Task<ExerciseInsight> Cached(string key, Func<Task<ExerciseInsight>> build, CancellationToken ct)
    {
        CachedInsight stored;
        lock (InsightCacheGate)
            stored = cache!.GetOrCreate(key, entry => {
                entry.Size = 1;
                entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(10);
                return new CachedInsight();
            })!;
        await stored.Gate.WaitAsync(ct);
        try { return stored.Value ??= await build(); }
        finally { stored.Gate.Release(); }
    }
}
