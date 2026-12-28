using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed record PlanReviewWorkout(Guid Id, string Name, DateTime StartedAt);
/// Workout names the finished workout the changes came from; Preview is the finish screen's own.
public sealed record PlanReviewView(PlanReviewWorkout Workout, FinishPlanPreview Preview);
/// Without a PlanUpdate the changes stay on that workout alone, and it is never asked about again.
public sealed record PlanReviewAnswerInput(Guid MutationId, FinishPlanUpdateInput? PlanUpdate = null);
public sealed record PlanReviewAnswer(List<FinishPlanEditView> ProgramUpdates);

/// The finish screen's question about later workouts, asked afterwards for a workout finished on the watch.
public sealed partial class WorkoutService
{
    private const string PlanReviewOperation = "workout.plan-review";

    /// Finished workouts that may still have a question, newest first, for the launch summary. Whether one really has
    /// something to offer is only worked out when a device that can ask is there to ask it.
    public async Task<List<Guid>> WaitingPlanReviews(CancellationToken ct)
    {
        var since = DateTime.UtcNow.AddDays(-WorkoutPlanReview.AskWithinDays);
        return await (from review in db.WorkoutPlanReviews.AsNoTracking()
            join workout in db.Workouts on review.Id equals workout.Id
            where review.CreatedAt >= since
            orderby workout.StartedAt descending, workout.Id
            select review.Id).ToListAsync(ct);
    }

    /// Keeps what the finish is about to leave out, inside the finish itself, so a late or repeated sync keeps it once.
    private async Task HoldPlanReview(WorkoutSession session, List<SessionExercise> exercises, List<CompletedSet> sets, CancellationToken ct)
    {
        if (session.ProgramId is not { } programId || !PlanReviewSnapshot.ChangedPlan(exercises)) return;
        var revisions = await db.Templates.AsNoTracking().Where(day => day.ProgramId == programId && !day.IsRestDay)
            .ToDictionaryAsync(day => day.Id, day => day.Revision, ct);
        db.WorkoutPlanReviews.Add(new WorkoutPlanReview
        {
            UserId = session.UserId, Id = session.Id,
            SnapshotJson = Json.Write(PlanReviewSnapshot.Capture(exercises, sets, revisions))
        });
    }

    /// The next question to ask, or null. The newest workout comes first, because a later choice for the same exercise
    /// replaces an earlier one. A workout whose changes no later workout can take any more is settled on the way.
    public async Task<PlanReviewView?> NextPlanReview(CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        // Nobody is asked about an earlier workout in the middle of the next one.
        if (await db.Workouts.AnyAsync(w => w.Active, ct)) return null;
        PlanReviewView? next = null;
        foreach (var id in await WaitingPlanReviews(ct))
        {
            var review = await db.WorkoutPlanReviews.SingleAsync(row => row.Id == id, ct);
            var session = await db.Workouts.SingleAsync(row => row.Id == id, ct);
            var plan = await ReadFinishPlan(session, ct, Json.Read<PlanReviewSnapshot>(review.SnapshotJson));
            if (plan.Preview.Options!.Any(CanApply))
            {
                next = new(new(session.Id, session.Name, session.StartedAt), plan.Preview);
                break;
            }
            db.WorkoutPlanReviews.Remove(review);
        }
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return next;
    }

    public async Task<PlanReviewAnswer> AnswerPlanReview(Guid id, PlanReviewAnswerInput input, CancellationToken ct)
    {
        var requestHash = Fingerprint(new { id, input.PlanUpdate });
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        if (await ReplayWorkoutMutation(id, input.MutationId, PlanReviewOperation, requestHash, ct) is { } replay)
            return new(replay.ProgramUpdates ?? []);
        var review = await db.WorkoutPlanReviews.SingleOrDefaultAsync(row => row.Id == id, ct);
        // Leaving the program alone is what an already settled question did too.
        if (review is null && input.PlanUpdate is null) return new([]);
        Validation.Require(review is not null, "These changes were already settled on another device.", 409);
        List<FinishPlanEditView> updates = [];
        if (input.PlanUpdate is { } planUpdate)
        {
            Validation.Require(!await db.Workouts.AnyAsync(w => w.Active, ct), "Finish the open workout before updating future ones.", 409);
            var session = await db.Workouts.SingleAsync(row => row.Id == id, ct);
            updates = await ApplyFinishPlan(session, planUpdate, ct, Json.Read<PlanReviewSnapshot>(review!.SnapshotJson));
            session.ProgramUpdatesJson = Json.Write(updates);
            session.Revision++;
        }
        db.WorkoutPlanReviews.Remove(review!);
        await RecordWorkoutMutation(input.MutationId, id, PlanReviewOperation, requestHash, ct, receiptChecked: true);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return new(updates);
    }

    /// Whether the finish screen would show this change; mirrors `applicableTargets` in `web/src/lib/finishPlanSelection.ts`.
    private static bool CanApply(FinishOption option)
        => option.Targets.Any(target => target.Repeat)
            ? option.Targets.Any(target => target is { Repeat: true, Skipped: false })
            : option.Targets.Any(target => !target.Skipped && !target.Label.Contains(DifferentDay, StringComparison.Ordinal));
}
