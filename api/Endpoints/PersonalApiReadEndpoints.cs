using Microsoft.AspNetCore.Mvc;
using Workout.Api.Services;

namespace Workout.Api.Endpoints;

/// Compact reads made for external agents. They are ordinary signed-in reads too, so the app and a
/// personal token see the same figures.
public static class PersonalApiReadEndpoints
{
    public static void MapPersonalApiReads(this WebApplication app)
    {
        app.MapGet("/api/personal-api/next-workout", async (PersonalNextWorkoutService next, CancellationToken ct)
            => await next.Get(ct)).AllowPersonalToken();
        app.MapGet("/api/personal-api/trends", async (string? range, string? timeZone, [FromQuery] Guid[]? exerciseId,
            PersonalTrendsService trends, CancellationToken ct) => await trends.Get(range, timeZone, exerciseId, ct)).AllowPersonalToken();
    }
}
