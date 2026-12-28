using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;

namespace Workout.Api.Services;

/// Deletes rows whose purpose has passed, so no bookkeeping table grows without bound. Training history is never touched.
public sealed class RetentionService(AppDb db, IConfiguration config)
{
    public async Task SweepExpired(CancellationToken ct)
    {
        var previousMaintenance = db.MaintenanceAccess;
        db.MaintenanceAccess = true;
        try
        {
            var now = DateTime.UtcNow;
            await SweepSignIn(now, ct);
            await SweepWork(now, ct);
            await SweepAi(now, ct);
        }
        finally { db.MaintenanceAccess = previousMaintenance; }
    }

    private async Task SweepSignIn(DateTime now, CancellationToken ct)
    {
        await db.Sessions.Where(session => session.Expires < now).ExecuteDeleteAsync(ct);
        await db.PersonalApiTokens.IgnoreQueryFilters().Where(token => token.ExpiresAt <= now).ExecuteDeleteAsync(ct);
        // A consent the user never returned from is otherwise never consumed, and pairing only
        // tidies up after itself when somebody pairs again.
        await db.GoogleHealthOAuthStates.IgnoreQueryFilters().Where(state => state.ExpiresAt < now).ExecuteDeleteAsync(ct);
        await db.WatchPairings.IgnoreQueryFilters().Where(pairing =>
                (pairing.ApprovedAt == null && pairing.ExpiresAt <= now) ||
                (pairing.ApprovedAt != null && pairing.ApprovedAt < now.AddDays(-7)))
            .ExecuteDeleteAsync(ct);
        await db.WatchDevices.IgnoreQueryFilters().Where(device => device.RevokedAt != null || device.ExpiresAt <= now)
            .ExecuteDeleteAsync(ct);
    }

    private async Task SweepWork(DateTime now, CancellationToken ct)
    {
        // Drafts of the retired file import can no longer be opened; they leave by age like any abandoned work.
        var draftCutoff = now.AddDays(-Setting("ImportDays", 30));
        await db.Imports.IgnoreQueryFilters().Where(draft => draft.Created < draftCutoff).ExecuteDeleteAsync(ct);

        var receiptCutoff = now.AddDays(-Setting("ReceiptDays", 90));
        await db.Receipts.IgnoreQueryFilters().Where(receipt => receipt.Created < receiptCutoff).ExecuteDeleteAsync(ct);
        await db.PreparedWorkouts.IgnoreQueryFilters().Where(plan => plan.ExpiresAt <= now).ExecuteDeleteAsync(ct);
        var askCutoff = now.AddDays(-WorkoutPlanReview.AskWithinDays);
        await db.WorkoutPlanReviews.IgnoreQueryFilters().Where(review => review.CreatedAt < askCutoff).ExecuteDeleteAsync(ct);
    }

    private async Task SweepAi(DateTime now, CancellationToken ct)
    {
        var turnCutoff = now.AddDays(-Setting("AiTurnRetentionDays", 90));
        var stuckCutoff = now.AddMinutes(-10);
        await db.AiConversationTurns.IgnoreQueryFilters()
            .Where(turn => turn.CreatedAt < turnCutoff || (turn.Status == "Pending" && turn.CreatedAt < stuckCutoff))
            .ExecuteDeleteAsync(ct);
        var usageCutoff = DateOnly.FromDateTime(now.AddMonths(-Setting("AiUsageMonths", 2)));
        await db.Usage.IgnoreQueryFilters().Where(usage => usage.Date < usageCutoff).ExecuteDeleteAsync(ct);
    }

    private int Setting(string name, int fallback) => Math.Max(1, config.GetValue($"Retention:{name}", fallback));
}
