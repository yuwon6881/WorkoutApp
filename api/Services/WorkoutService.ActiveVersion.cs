using Microsoft.EntityFrameworkCore;

namespace Workout.Api.Services;

/// The open workout's identity and revision; both null when none is open.
/// When the caller names the session and revision it already holds, a changed or finished session is
/// returned in the same round trip so resuming from a watch edit does not wait for a second request.
public sealed record ActiveWorkoutVersion(Guid? Id, int? Revision, SessionView? Session = null);

public sealed partial class WorkoutService
{
    /// Every set, rest, timing and exercise change moves the revision, so a device showing the
    /// workout can ask this often and read the session only when another device changed it.
    public async Task<ActiveWorkoutVersion> ActiveVersion(CancellationToken ct, Guid? sessionId = null, int? sinceRevision = null)
    {
        var active = await db.Workouts.AsNoTracking()
            .Where(workout => workout.Active)
            .Select(workout => new { workout.Id, workout.Revision })
            .SingleOrDefaultAsync(ct);

        if (sessionId is not { } knownId || sinceRevision is not { } knownRevision)
            return active is null ? new ActiveWorkoutVersion(null, null) : new ActiveWorkoutVersion(active.Id, active.Revision);

        if (active is not null && active.Id == knownId && active.Revision <= knownRevision)
            return new ActiveWorkoutVersion(active.Id, active.Revision);

        var session = await db.Workouts.AsNoTracking().SingleOrDefaultAsync(workout => workout.Id == knownId, ct);
        var view = session is null ? null : await View(session, ct);
        return new ActiveWorkoutVersion(active?.Id, active?.Revision, view);
    }
}
