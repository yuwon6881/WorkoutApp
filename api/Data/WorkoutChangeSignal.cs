using System.Collections.Concurrent;

namespace Workout.Api.Data;

/// Wakes the requests waiting to hear that an account's saved data moved. It only shortens the wait:
/// the waiter reads the database again itself, so a signal from another instance that never arrives
/// costs a few seconds and never a change.
public static class WorkoutChangeSignal
{
    private static readonly ConcurrentDictionary<Guid, TaskCompletionSource> Waiting = new();

    /// Completes at the account's next committed change. Take it before reading, so a change committed
    /// between the read and the wait is not missed.
    public static Task Next(Guid user) => Waiting.GetOrAdd(user,
        static _ => new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously)).Task;

    public static void Notify(Guid? user)
    {
        if (user is { } id && Waiting.TryRemove(id, out var waiting)) waiting.TrySetResult();
    }
}
