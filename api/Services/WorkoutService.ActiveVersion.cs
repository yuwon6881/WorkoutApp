using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;

namespace Workout.Api.Services;

/// The open workout's identity and revision; both null when none is open.
/// When the caller names the session and revision it already holds, a changed or finished session is
/// returned in the same round trip so resuming from a watch edit does not wait for a second request.
/// `Settings` is sent to a watch only: what the revision does not cover (see `WatchActiveTag.Settings`).
public sealed record ActiveWorkoutVersion(
    Guid? Id,
    int? Revision,
    SessionView? Session = null,
    string? Settings = null,
    Guid? ActiveExerciseId = null,
    DateTime? ActiveExerciseUpdatedAt = null);

public sealed partial class WorkoutService
{
    /// Longest a request is held: well inside the proxies' and devices' own limits.
    public const int MaxVersionWaitSeconds = 15;
    /// A change saved by another instance (during a deploy) signals nothing here, so a held request looks again.
    private static readonly TimeSpan VersionRecheck = TimeSpan.FromSeconds(3);

    /// Every set, rest, timing and exercise change moves the revision, while focus changes move
    /// `ActiveExerciseUpdatedAt` without bumping `Revision` so tab switches never cause save/finish
    /// conflicts. A moved revision returns the full session inline; a focus-only change returns the
    /// lightweight version payload alone.
    public async Task<ActiveWorkoutVersion> ActiveVersion(CancellationToken ct, Guid? sessionId = null, int? sinceRevision = null,
        bool openOnly = false, DateTimeOffset? sinceFocusAt = null)
    {
        // The route is left out of the request-wide read gate, which a held request would keep shut.
        await using var gate = await MutationLock.AcquireRead(db, ct);
        var current = await db.Workouts.AsNoTracking()
            .Where(workout => workout.Active)
            .Select(workout => new
            {
                workout.Id,
                workout.Revision,
                // A removed exercise leaves its id behind; a focus nobody can show would keep waking devices.
                Focused = workout.ActiveExerciseId != null
                    && db.SessionExercises.Any(e => e.Id == workout.ActiveExerciseId && e.SessionId == workout.Id),
                workout.ActiveExerciseId,
                workout.ActiveExerciseUpdatedAt
            })
            .Select(workout => new ActiveWorkoutVersion(workout.Id, workout.Revision, null, null,
                workout.Focused ? workout.ActiveExerciseId : null, workout.Focused ? workout.ActiveExerciseUpdatedAt : null))
            .SingleOrDefaultAsync(ct) ?? new ActiveWorkoutVersion(null, null);
        if (sessionId is not { } knownId || sinceRevision is null || SameRevision(current, sessionId, sinceRevision)) return current;

        var session = await db.Workouts.AsNoTracking().SingleOrDefaultAsync(workout => workout.Id == knownId && (!openOnly || workout.Active), ct);
        return session is null ? current : current with { Session = await View(session, ct) };
    }

    /// Answers as soon as the open workout differs in revision or has a newer focused exercise, or
    /// with the same version once the wait is over. No connection or lock is held while waiting.
    public async Task<ActiveWorkoutVersion> ActiveVersionAfter(Guid? sessionId, int? sinceRevision, TimeSpan wait,
        CancellationToken stopping, CancellationToken ct, bool openOnly = false, DateTimeOffset? sinceFocusAt = null,
        TimeSpan? recheckEvery = null)
    {
        var until = DateTime.UtcNow + wait;
        var recheck = recheckEvery ?? VersionRecheck;
        while (true)
        {
            var changed = db.CurrentUser is { } user ? WorkoutChangeSignal.Next(user) : Task.CompletedTask;
            var current = await ActiveVersion(ct, sessionId, sinceRevision, openOnly, sinceFocusAt);
            var left = until - DateTime.UtcNow;
            if (!SameWorkout(current, sessionId, sinceRevision, sinceFocusAt) || left <= TimeSpan.Zero || stopping.IsCancellationRequested) return current;
            using var waiting = CancellationTokenSource.CreateLinkedTokenSource(ct, stopping);
            await Task.WhenAny(changed, Task.Delay(left < recheck ? left : recheck, waiting.Token));
            await waiting.CancelAsync();
            ct.ThrowIfCancellationRequested();
        }
    }

    private static bool SameRevision(ActiveWorkoutVersion current, Guid? sessionId, int? sinceRevision)
        => current.Id == sessionId && (current.Revision ?? 0) <= (sinceRevision ?? 0);

    private static bool SameWorkout(ActiveWorkoutVersion current, Guid? sessionId, int? sinceRevision, DateTimeOffset? sinceFocusAt)
        => SameRevision(current, sessionId, sinceRevision) && !FocusMoved(current, sinceFocusAt);

    private static bool FocusMoved(ActiveWorkoutVersion current, DateTimeOffset? sinceFocusAt)
        => sinceFocusAt is { } known && current.ActiveExerciseId is not null
            && current.ActiveExerciseUpdatedAt is { } actual && actual > known.UtcDateTime;
}
