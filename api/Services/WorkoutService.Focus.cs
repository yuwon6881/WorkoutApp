using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// Focus selection reported by phone or watch. `OccurredAt` is in server time so the server can
/// keep whichever device focused later even when an offline selection arrives out of order.
public sealed record WorkoutFocusInput(Guid ExerciseId, DateTimeOffset? OccurredAt = null);

public sealed record WorkoutFocusView(Guid? ActiveExerciseId, DateTime? ActiveExerciseUpdatedAt);

public sealed partial class WorkoutService
{
    /// Updates the open workout's focused exercise when `OccurredAt` is newer than the stored
    /// focus timestamp. Leaves `Revision` untouched so switching tabs on one device never creates
    /// a save, rest, or finish conflict on another, while still signaling waiting devices.
    public async Task<WorkoutFocusView> SetActiveExercise(Guid sessionId, WorkoutFocusInput input, CancellationToken ct)
    {
        Validation.Require(input.ExerciseId != Guid.Empty, "An exercise is required.");
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var session = await db.Workouts.SingleOrDefaultAsync(w => w.Id == sessionId, ct);
        Validation.Require(session != null, "That workout no longer exists.", 404);
        if (!session!.Active)
            return new WorkoutFocusView(session.ActiveExerciseId, session.ActiveExerciseUpdatedAt);

        var exists = await db.SessionExercises.AsNoTracking()
            .AnyAsync(e => e.Id == input.ExerciseId && e.SessionId == sessionId, ct);
        Validation.Require(exists, "That exercise is no longer in this workout.", 404);

        var now = TruncateToMilliseconds(DateTime.UtcNow);
        var at = FocusTime(input.OccurredAt, session, now);
        var currentAt = session.ActiveExerciseUpdatedAt;
        if (input.OccurredAt is null && currentAt is { } cur && at <= cur && session.ActiveExerciseId != input.ExerciseId)
            at = cur.AddMilliseconds(1);

        var shouldUpdate = currentAt is null || at > currentAt;
        if (shouldUpdate)
        {
            session.ActiveExerciseId = input.ExerciseId;
            session.ActiveExerciseUpdatedAt = at;
            await db.SaveChangesAsync(ct);
            await gate.Commit(ct);
        }

        return new WorkoutFocusView(session.ActiveExerciseId, session.ActiveExerciseUpdatedAt);
    }

    private static DateTime FocusTime(DateTimeOffset? occurredAt, WorkoutSession session, DateTime now)
    {
        if (occurredAt is null) return now;
        var value = TruncateToMilliseconds(occurredAt.Value.UtcDateTime);
        // Clamp a fast client clock to server now so it can never lock out the other device.
        if (value > now) return now;
        var floor = TruncateToMilliseconds(session.StartedAt.AddMinutes(-5));
        return value < floor ? floor : value;
    }

    private static DateTime TruncateToMilliseconds(DateTime value)
        => new(value.Ticks - (value.Ticks % TimeSpan.TicksPerMillisecond), DateTimeKind.Utc);
}
