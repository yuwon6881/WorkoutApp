using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Services;

namespace Workout.Api.Endpoints;

public sealed record WatchPairingStartInput(string DeviceId, string DeviceName, string DeviceToken);
public sealed record WatchPairingStatusInput(Guid PairingId, string DeviceToken);
public sealed record WatchPairingApproveInput(string Code);
public sealed record WatchFinishInput(int Revision, Guid MutationId, DateTimeOffset FinishedAt);

public static class WatchEndpoints
{
    public static void MapWatch(this WebApplication app)
    {
        app.MapPost("/api/watch/integrations/google-health/sync-data", async (AppDb db,
            IServiceScopeFactory scopes, ILogger<WorkoutService> logger, CancellationToken ct) =>
        {
            await GoogleHealthWorkoutFlush.ForActiveUserAsync(scopes, db.CurrentUser, logger, ct);
            return Results.NoContent();
        });
        app.MapPost("/api/watch/pairing/start", async (WatchPairingStartInput input, WatchPairingService pairings, CancellationToken ct)
            => Results.Ok(await pairings.Start(input.DeviceId, input.DeviceName, input.DeviceToken, ct)))
            .RequireRateLimiting("watch-pair-start");
        app.MapPost("/api/watch/pairing/status", async (WatchPairingStatusInput input, WatchPairingService pairings, CancellationToken ct)
            => Results.Ok(await pairings.Status(input.PairingId, input.DeviceToken, ct)))
            .RequireRateLimiting("watch-pair-status");
        app.MapPost("/api/watch/pairing/approve", async (WatchPairingApproveInput input, WatchPairingService pairings, CancellationToken ct)
            => Results.Ok(await pairings.Approve(input.Code, ct)))
            .RequireRateLimiting("watch-pair-approve");

        app.MapGet("/api/watch/devices", async (WatchPairingService pairings, CancellationToken ct)
            => Results.Ok(await pairings.List(ct)));
        app.MapDelete("/api/watch/devices/{id:guid}", async (Guid id, WatchPairingService pairings, CancellationToken ct) =>
        {
            await pairings.Revoke(id, ct);
            return Results.NoContent();
        });

        app.MapGet("/api/watch/active", async (AppDb db, WorkoutService workouts, HttpContext http, CancellationToken ct) =>
        {
            var user = await db.Users.AsNoTracking().SingleAsync(item => item.Id == db.CurrentUser, ct);
            var tag = await WatchActiveTag.Compute(db, user, ct);
            if (http.Request.Headers.IfNoneMatch == tag)
            {
                http.Response.Headers.ETag = tag;
                return Results.StatusCode(StatusCodes.Status304NotModified);
            }
            http.Response.Headers.ETag = tag;
            // Read before the workout: a setting changed in between then shows as a newer tag and is read again.
            var settings = await WatchActiveTag.Settings(db, ct);
            // workouts.Active already attaches the active gym's resolved load rules via WithLoadGrids.
            var session = await workouts.Active(ct);
            return Results.Ok(new { unit = user.Unit, restSeconds = user.RestSeconds, trackRir = user.TrackRir, settings, session });
        });
        app.MapGet("/api/watch/workouts/{id:guid}", async (Guid id, WorkoutService workouts, CancellationToken ct)
            => Results.Ok(await WatchWorkoutAccess.ActiveSession(workouts, id, ct)));
        app.MapPatch("/api/watch/workouts/{id:guid}/sets/{setId:guid}", async (Guid id, Guid setId, JsonElement payload,
            WorkoutService workouts, ProgressionService progression, CancellationToken ct)
            => Results.Ok(await WatchWorkoutAccess.WithLoadRules(await workouts.PatchSet(id, setId, WatchWorkoutAccess.SetPatch(payload), ct), progression, ct)));
        app.MapPost("/api/watch/workouts/{id:guid}/pause", async (Guid id, WorkoutTimingInput input, WorkoutService workouts, ProgressionService progression, CancellationToken ct)
            => Results.Ok(await WatchWorkoutAccess.WithLoadRules(await workouts.Pause(id, input, ct), progression, ct)));
        app.MapPost("/api/watch/workouts/{id:guid}/resume", async (Guid id, WorkoutTimingInput input, WorkoutService workouts, ProgressionService progression, CancellationToken ct)
            => Results.Ok(await WatchWorkoutAccess.WithLoadRules(await workouts.Resume(id, input, ct), progression, ct)));
        app.MapPost("/api/watch/workouts/{id:guid}/rest", async (Guid id, WorkoutRestMutationInput input, WorkoutService workouts, ProgressionService progression, CancellationToken ct)
            => Results.Ok(await WatchWorkoutAccess.WithLoadRules(await workouts.MutateRest(id, input, ct), progression, ct)));
        app.MapPost("/api/watch/workouts/{id:guid}/focus", async (Guid id, WorkoutFocusInput input, WorkoutService workouts, CancellationToken ct)
            => Results.Ok(await workouts.SetActiveExercise(id, input, ct)));
        app.MapPost("/api/watch/workouts/{id:guid}/finish", async (Guid id, WatchFinishInput input,
            WorkoutService workouts, AppDb db, IServiceScopeFactory scopes, ILogger<WorkoutService> logger, HttpContext http, CancellationToken ct) =>
        {
            var finished = await workouts.Finish(id, input.Revision, ct,
                retainExerciseSwaps: false, mutationId: input.MutationId, finishedAt: input.FinishedAt);
            await IntegrationDispatch.AfterCommit(http,
                () => db.GoogleHealthWorkoutSyncWork.AsNoTracking().AnyAsync(work =>
                    work.ProcessingState == "pending" || work.ProcessingState == "processing" || work.ProcessingState == "awaiting_operation", ct),
                () => GoogleHealthWorkoutFlush.ForActiveUserAsync(scopes, db.CurrentUser, logger, ct));
            return Results.Ok(finished);
        });
        app.MapPost("/api/watch/session/revoke", async (HttpContext http, WatchPairingService pairings, CancellationToken ct) =>
        {
            var token = http.Request.Headers[WatchAuthentication.DeviceTokenHeader].ToString();
            await pairings.RevokeCurrent(token, ct);
            return Results.NoContent();
        });
    }
}
