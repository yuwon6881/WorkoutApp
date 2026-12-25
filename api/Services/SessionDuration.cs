using Workout.Api.Data;

namespace Workout.Api.Services;

/// How long a workout took without its pauses. The calendar, the training totals and Ask AI all read it here, so one
/// workout is never two lengths.
public static class SessionDuration
{
    /// Whole minutes from the start until then. A workout still paused at that moment has been paused ever since.
    public static int Minutes(WorkoutSession session, DateTime until)
    {
        var paused = session.PausedSeconds + (session.PausedAt is { } at ? Math.Max(0, (long)Math.Round((until - at).TotalSeconds)) : 0);
        return Math.Max(1, (int)Math.Round(Math.Max(0, (until - session.StartedAt).TotalSeconds - paused) / 60));
    }

    /// The finished length, or the time spent so far while the workout is open.
    public static int Minutes(WorkoutSession session) => Minutes(session, session.FinishedAt ?? DateTime.UtcNow);
}
