using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;

namespace Workout.Api.Services;

/// The open workout's identity and revision; both null when none is open.
/// When the caller names the session and revision it already holds, a changed or finished session is
/// returned in the same round trip so resuming from a watch edit does not wait for a second request.
/// `Settings` is sent to a watch only: what the revision does not cover (see `WatchActiveTag.Settings`).
public sealed record ActiveWorkoutVersion(Guid? Id, int? Revision, SessionView? Session = null, string? Settings = null);

public sealed partial class WorkoutService
{
    /// Longest a request is held: well inside the proxies' and devices' own limits.
    public const int MaxVersionWaitSeconds = 15;
    /// A change saved by another instance (during a deploy) signals nothing here, so a held request looks again.
    private static readonly TimeSpan VersionRecheck = TimeSpan.FromSeconds(3);

    /// Every set, rest, timing and exercise change moves the revision, so a device showing the
    /// workout can ask this often and read the session only when another device changed it.
    /// Given the session and revision the device has, a moved or finished session comes back with the answer.
    /// With `openOnly` a workout that is no longer open is reported as gone, without its details.
    public async Task<ActiveWorkoutVersion> ActiveVersion(CancellationToken ct, Guid? sessionId = null, int? sinceRevision = null, bool openOnly = false)
    {
        // The route is left out of the request-wide read gate, which a held request would keep shut.
        await using var gate = await MutationLock.AcquireRead(db, ct);
        var current = await db.Workouts.AsNoTracking()
            .Where(workout => workout.Active)
            .Select(workout => new ActiveWorkoutVersion(workout.Id, workout.Revision, null))
            .SingleOrDefaultAsync(ct) ?? new ActiveWorkoutVersion(null, null);
        if (sessionId is not { } knownId || sinceRevision is null || SameWorkout(current, sessionId, sinceRevision)) return current;

        var session = await db.Workouts.AsNoTracking().SingleOrDefaultAsync(workout => workout.Id == knownId && (!openOnly || workout.Active), ct);
        return session is null ? current : current with { Session = await View(session, ct) };
    }

    /// Answers as soon as the open workout is no longer the one the device already has, or with the
    /// same version once the wait is over. No connection or lock is held while waiting.
    public async Task<ActiveWorkoutVersion> ActiveVersionAfter(Guid? sessionId, int? sinceRevision, TimeSpan wait, CancellationToken stopping, CancellationToken ct, bool openOnly = false)
    {
        var until = DateTime.UtcNow + wait;
        while (true)
        {
            var changed = db.CurrentUser is { } user ? WorkoutChangeSignal.Next(user) : Task.CompletedTask;
            var current = await ActiveVersion(ct, sessionId, sinceRevision, openOnly);
            var left = until - DateTime.UtcNow;
            if (!SameWorkout(current, sessionId, sinceRevision) || left <= TimeSpan.Zero || stopping.IsCancellationRequested) return current;
            using var waiting = CancellationTokenSource.CreateLinkedTokenSource(ct, stopping);
            await Task.WhenAny(changed, Task.Delay(left < VersionRecheck ? left : VersionRecheck, waiting.Token));
            await waiting.CancelAsync();
            ct.ThrowIfCancellationRequested();
        }
    }

    private static bool SameWorkout(ActiveWorkoutVersion current, Guid? sessionId, int? sinceRevision)
        => current.Id == sessionId && (current.Revision ?? 0) <= (sinceRevision ?? 0);
}
