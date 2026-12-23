using Workout.Api.Domain;
using Workout.Api.Services;

namespace Workout.Api.Endpoints;

public static class MaintenanceEndpoints
{
    public static void MapMaintenance(this WebApplication app)
    {
        // Cloud Scheduler invokes this daily to run the retention sweep that keeps sessions,
        // receipts, and usage rows bounded, and to retry Google Health uploads that neither the
        // finishing request nor a later visit managed to send. The address keeps its original name
        // because the scheduler job calls it. This service is reachable without Cloud Run IAM, so
        // the route answers 404 unless the caller presents an allow-listed Google identity token.
        app.MapPost("/internal/import-maintenance", async (HttpRequest request, MaintenanceGate gate, RetentionService retention, GoogleHealthWorkoutSyncService workoutSync, CancellationToken ct) =>
        {
            Validation.Require(await gate.Allow(request, ct), "Maintenance is not available.", 404);
            await retention.SweepExpired(ct);
            var googleHealth = await workoutSync.ProcessDueAsync(ct);
            return Results.Ok(new { swept = true, googleHealth });
        }).DisableAntiforgery();
    }
}
