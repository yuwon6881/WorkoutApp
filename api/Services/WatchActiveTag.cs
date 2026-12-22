using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// <summary>
/// Computes a lightweight entity tag (ETag) for the active workout watch polling endpoint.
/// Each segment of the tag is included for specific cache invalidation:
/// - userId: scopes the tag to the authenticated account.
/// - user preferences (unit, restSeconds, trackRir): invalidate when display units, rest timer, or RIR preference change.
/// - counters (programs, templates, sessions, imports, progress, customExercises, exerciseLoads, preferences, history): cover every other user-owned input transactionally bumped in ResourceGenerations.
/// - activeId or none: distinguishes whether an active workout exists ("none" vs session GUID).
/// - activeRevision: revision covers every session edit made during the live workout.
/// - restElapsed (0 or 1): rest elapsed covers the time-dependent field when a running rest passes its deadline (RestDeadlineUtc &lt;= DateTime.UtcNow).
/// - catalogVersion (ModuleVersionId): assembly id covers the seed catalog so any new deployment invalidates every tag.
/// </summary>
public static class WatchActiveTag
{
    private static readonly Guid CatalogVersion = typeof(WatchActiveTag).Assembly.ManifestModule.ModuleVersionId;

    /// The inputs a watch shows that no workout revision covers: units, rest length, RIR tracking, the gym and its
    /// load rules, and custom exercise names, and with no workout open the plan its next workout comes from. Every one
    /// of them is also part of the full tag, so an unchanged full tag means unchanged settings.
    public static async Task<string> Settings(AppDb db, bool workoutOpen, CancellationToken ct = default)
    {
        var user = await db.Users.AsNoTracking().SingleAsync(item => item.Id == db.CurrentUser, ct);
        var generation = await db.ResourceGenerations.AsNoTracking().SingleOrDefaultAsync(ct) ?? new ResourceGeneration();
        var gymId = user.ActiveGymProfileId?.ToString("N") ?? "none";
        var plan = workoutOpen ? "open" : $"{generation.Programs}:{generation.Templates}:{generation.Progress}";
        return $"{user.Unit}:{user.RestSeconds}:{user.TrackRir}:{gymId}:{generation.CustomExercises}:{generation.ExerciseLoads}:{generation.Preferences}:{plan}:{CatalogVersion:N}";
    }

    public static async Task<string> Compute(AppDb db, AppUser user, CancellationToken ct = default)
    {
        var generation = await db.ResourceGenerations.AsNoTracking().SingleOrDefaultAsync(ct) ?? new ResourceGeneration();
        var active = await db.Workouts.AsNoTracking()
            .Where(w => w.Active)
            .Select(w => new { w.Id, w.Revision, w.RestStatus, w.RestDeadlineUtc, w.ActiveExerciseId, w.ActiveExerciseUpdatedAt })
            .SingleOrDefaultAsync(ct);

        var activeId = active is not null ? active.Id.ToString("N") : "none";
        var activeRevision = active?.Revision ?? 0;
        var focusId = active?.ActiveExerciseId?.ToString("N") ?? "none";
        var focusTicks = active?.ActiveExerciseUpdatedAt?.Ticks ?? 0;
        var restElapsed = active is not null &&
            active.RestStatus == WorkoutRestStatus.Running &&
            active.RestDeadlineUtc is { } deadline &&
            deadline <= DateTime.UtcNow ? 1 : 0;

        var gymId = user.ActiveGymProfileId?.ToString("N") ?? "none";
        return $"\"watch-active:{user.Id:N}:{user.Unit}:{user.RestSeconds}:{user.TrackRir}:{gymId}:{generation.Programs}:{generation.Templates}:{generation.Sessions}:{generation.Imports}:{generation.Progress}:{generation.CustomExercises}:{generation.ExerciseLoads}:{generation.Preferences}:{generation.History}:{activeId}:{activeRevision}:{focusId}:{focusTicks}:{restElapsed}:{CatalogVersion:N}\"";
    }
}
