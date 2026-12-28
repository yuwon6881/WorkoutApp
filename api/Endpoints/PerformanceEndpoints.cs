using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Services;

namespace Workout.Api.Endpoints;

public static class PerformanceEndpoints
{
    public static void MapPerformanceReads(this WebApplication app)
    {
        app.MapGet("/api/bootstrap/launch", async (AppDb db, ProgramService programs, WorkoutService workouts,
            CancellationToken ct) =>
        {
            var user = await db.Users.AsNoTracking().SingleAsync(row => row.Id == db.CurrentUser, ct);
            var (program, next) = await programs.UpNext(ct);
            var generation = await db.ResourceGenerations.AsNoTracking().SingleOrDefaultAsync(ct) ?? new ResourceGeneration();
            var activeWorkout = await workouts.Active(ct);
            var gym = await GymProfiles.Launch(db, ct);
            return new {
                resourceVersions = ResourceVersions.For(generation, user.Unit, gym?.Active.Id == user.ActiveGymProfileId ? null : gym?.Active.Id),
                account = new { user.Id, displayName = user.DisplayName },
                preferences = new { user.Unit, user.Theme, user.RestSeconds, user.RestAlerts, user.TrackRir },
                activeWorkout, activeProgram = program, nextWorkout = next,
                workoutHero = await WorkoutHeroReadService.Get(db, next?.Id, activeWorkout, ct),
                imports = RetiredImports.None,
                gym,
                planReviews = await workouts.WaitingPlanReviews(ct),
                navigationCounts = new { programs = await db.Programs.CountAsync(ct), templates = await db.Templates.CountAsync(day => day.ProgramId == null, ct) }
            };
        });
        app.MapGet("/api/history/summaries", async (DateTime? beforeAt, Guid? beforeId, int? size, bool? includeTotal, AppDb db, CancellationToken ct)
            => await HistoryReadService.Get(db, beforeAt, beforeId, size ?? 20, ct, includeTotal ?? true)).AllowPersonalToken();
    }
}
