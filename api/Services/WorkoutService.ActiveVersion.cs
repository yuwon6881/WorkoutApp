using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;

namespace Workout.Api.Services;

/// The open workout's identity and revision; both null when none is open.
public sealed record ActiveWorkoutVersion(Guid? Id, int? Revision);

public sealed partial class WorkoutService
{
    /// Longest a request is held: well inside the proxies' and devices' own limits.
    public const int MaxVersionWaitSeconds = 15;
    /// A change saved by another instance (during a deploy) signals nothing here, so a held request looks again.
    private static readonly TimeSpan VersionRecheck = TimeSpan.FromSeconds(3);

    /// Every set, rest, timing and exercise change moves the revision, so a device showing the
    /// workout can ask this often and read the session only when another device changed it.
    public async Task<ActiveWorkoutVersion> ActiveVersion(CancellationToken ct)
    {
        // The route is left out of the request-wide read gate, which a held request would keep shut.
        await using var gate = await MutationLock.AcquireRead(db, ct);
        return await db.Workouts.AsNoTracking()
            .Where(workout => workout.Active)
            .Select(workout => new ActiveWorkoutVersion(workout.Id, workout.Revision))
            .SingleOrDefaultAsync(ct) ?? new ActiveWorkoutVersion(null, null);
    }

    /// Answers as soon as the open workout is no longer the one the device already has, or with the
    /// same version once the wait is over. No connection or lock is held while waiting.
    public async Task<ActiveWorkoutVersion> ActiveVersionAfter(ActiveWorkoutVersion known, TimeSpan wait, CancellationToken stopping, CancellationToken ct)
    {
        var until = DateTime.UtcNow + wait;
        while (true)
        {
            var changed = db.CurrentUser is { } user ? WorkoutChangeSignal.Next(user) : Task.CompletedTask;
            var current = await ActiveVersion(ct);
            var left = until - DateTime.UtcNow;
            if (current != known || left <= TimeSpan.Zero || stopping.IsCancellationRequested) return current;
            using var waiting = CancellationTokenSource.CreateLinkedTokenSource(ct, stopping);
            await Task.WhenAny(changed, Task.Delay(left < VersionRecheck ? left : VersionRecheck, waiting.Token));
            await waiting.CancelAsync();
            ct.ThrowIfCancellationRequested();
        }
    }
}
