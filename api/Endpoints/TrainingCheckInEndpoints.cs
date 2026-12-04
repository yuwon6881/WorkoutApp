using Workout.Api.Data;
using Workout.Api.Services;

namespace Workout.Api.Endpoints;

internal static class TrainingCheckInEndpoints
{
    public static void MapTrainingCheckIns(this WebApplication app)
    {
        app.MapGet("/api/personal-api/training-check-ins", (DateOnly from, DateOnly to, AppDb db, CancellationToken ct)
            => TrainingCheckInService.Read(db, from, to, ct)).AllowPersonalToken();

        var sessionOnly = app.MapGroup("/api/training-check-ins");
        sessionOnly.MapPut("/{date}", (DateOnly date, TrainingCheckInInput input, AppDb db, CancellationToken ct)
            => TrainingCheckInService.Save(db, date, input, ct));
        sessionOnly.MapDelete("/{date}", async (DateOnly date, Guid revision, AppDb db, CancellationToken ct) =>
        {
            await TrainingCheckInService.Delete(db, date, revision, ct);
            return Results.NoContent();
        });
    }
}
