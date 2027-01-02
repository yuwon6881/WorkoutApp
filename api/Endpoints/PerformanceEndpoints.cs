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
            // First, as it may have to put a program's week right, which moves the versions read after it.
            var (program, next) = await programs.UpNext(ct);
            var account = await db.Users.AsNoTracking().Where(row => row.Id == db.CurrentUser).Select(row => new
            {
                User = row,
                Generation = db.ResourceGenerations.FirstOrDefault(),
                OpenWorkoutGym = GymProfiles.OpenWorkoutGym(db).FirstOrDefault(),
                Programs = db.Programs.Count(),
                Templates = db.Templates.Count(day => day.ProgramId == null)
            }).SingleAsync(ct);
            var user = account.User;
            var generation = account.Generation ?? new ResourceGeneration();
            var activeWorkout = await workouts.Active(ct);
            var gym = await GymProfiles.Launch(db, account.OpenWorkoutGym ?? user.ActiveGymProfileId, ct);
            return new {
                resourceVersions = ResourceVersions.For(generation, user.Unit, gym?.Active.Id == user.ActiveGymProfileId ? null : gym?.Active.Id),
                account = new { user.Id, displayName = user.DisplayName },
                preferences = new { user.Unit, user.Theme, user.RestSeconds, user.RestAlerts, user.TrackRir },
                activeWorkout, activeProgram = program, nextWorkout = next,
                workoutHero = await WorkoutHeroReadService.Get(db, next?.Id, activeWorkout, ct),
                imports = RetiredImports.None,
                gym,
                planReviews = await workouts.WaitingPlanReviews(ct),
                navigationCounts = new { programs = account.Programs, templates = account.Templates }
            };
        });
        app.MapGet("/api/history/summaries", async (DateTime? beforeAt, Guid? beforeId, int? size, bool? includeTotal, AppDb db, CancellationToken ct)
            => await HistoryReadService.Get(db, beforeAt, beforeId, size ?? 20, ct, includeTotal ?? true)).AllowPersonalToken();
    }
}
