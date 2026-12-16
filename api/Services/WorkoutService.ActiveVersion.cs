using Microsoft.EntityFrameworkCore;

namespace Workout.Api.Services;

/// The open workout's identity and revision; both null when none is open.
public sealed record ActiveWorkoutVersion(Guid? Id, int? Revision);

public sealed partial class WorkoutService
{
    /// Every set, rest, timing and exercise change moves the revision, so a device showing the
    /// workout can ask this often and read the session only when another device changed it.
    public async Task<ActiveWorkoutVersion> ActiveVersion(CancellationToken ct)
        => await db.Workouts.AsNoTracking()
            .Where(workout => workout.Active)
            .Select(workout => new ActiveWorkoutVersion(workout.Id, workout.Revision))
            .SingleOrDefaultAsync(ct) ?? new ActiveWorkoutVersion(null, null);
}
