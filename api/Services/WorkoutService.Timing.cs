using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed record WorkoutTimingInput(int? Revision, Guid? MutationId, DateTimeOffset OccurredAt);
public sealed record WorkoutDurationInput(int? Revision, Guid? MutationId, int DurationSeconds, DateTimeOffset OccurredAt);

public sealed partial class WorkoutService
{
    private sealed record FinishMutation(int? Revision, bool RetainExerciseSwaps, DateTimeOffset? FinishedAt);

    public Task<SessionView> Pause(Guid id, WorkoutTimingInput input, CancellationToken ct)
        => ChangePauseState(id, input, pause: true, ct);

    public Task<SessionView> Resume(Guid id, WorkoutTimingInput input, CancellationToken ct)
        => ChangePauseState(id, input, pause: false, ct);

    public async Task<SessionView> AdjustDuration(Guid id, WorkoutDurationInput input, CancellationToken ct)
    {
        const string operation = "workout.duration";
        var requestHash = Fingerprint(input);
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var session = await db.Workouts.SingleOrDefaultAsync(workout => workout.Id == id, ct);
        Validation.Require(session is not null, "That workout no longer exists.", 404);

        var replay = await ReplayWorkoutMutation(id, input.MutationId, operation, requestHash, ct);
        if (replay is not null)
        {
            await gate.Commit(ct);
            return replay;
        }

        Validation.Require(session!.Active, "This workout is already saved to your history.", 409);
        Validation.Require(input.MutationId is { } mutationId && mutationId != Guid.Empty,
            "A duration adjustment needs an operation identity.");
        Validation.Require(input.Revision is not null, "The workout revision is required.", 409);
        TemplateService.RequireFresh(input.Revision, session.Revision);
        Validation.Require(input.DurationSeconds is >= 60 and <= 24 * 60 * 60,
            "Workout duration must be between 1 minute and 24 hours.");
        var occurredAt = ValidateWorkoutTime(input.OccurredAt, session, "The duration adjustment");
        var previousEvent = session.LastTimingEventAt ?? session.StartedAt;
        Validation.Require(occurredAt >= previousEvent, "Workout timing changes must be applied in order.", 409);

        var referenceAt = session.PausedAt ?? occurredAt;
        var wallSeconds = RoundedSeconds(referenceAt - session.StartedAt);
        var desiredPaused = wallSeconds - input.DurationSeconds;
        if (desiredPaused >= 0)
        {
            // Shortening a stalled workout increases paused time without moving StartedAt,
            // preserving the workout's calendar day and monotonic timing history.
            session.PausedSeconds = desiredPaused;
        }
        else
        {
            // Lengthening beyond wall time moves StartedAt earlier and clears paused time,
            // which still keeps LastTimingEventAt >= StartedAt.
            session.PausedSeconds = 0;
            session.StartedAt = referenceAt.AddSeconds(-input.DurationSeconds);
        }

        session.LastTimingEventAt = occurredAt;
        session.Revision++;
        await RecordWorkoutMutation(input.MutationId, id, operation, requestHash, ct, receiptChecked: true);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return await Get(id, ct);
    }

    private async Task<SessionView> ChangePauseState(Guid id, WorkoutTimingInput input, bool pause, CancellationToken ct)
    {
        var operation = pause ? "workout.pause" : "workout.resume";
        var requestHash = Fingerprint(input);
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var session = await db.Workouts.SingleOrDefaultAsync(workout => workout.Id == id, ct);
        Validation.Require(session is not null, "That workout no longer exists.", 404);

        var replay = await ReplayWorkoutMutation(id, input.MutationId, operation, requestHash, ct);
        if (replay is not null)
        {
            await gate.Commit(ct);
            return replay;
        }

        Validation.Require(session!.Active, "This workout is already saved to your history.", 409);
        Validation.Require(input.MutationId is { } mutationId && mutationId != Guid.Empty,
            "A timing change needs an operation identity.");
        Validation.Require(input.Revision is not null, "The workout revision is required.", 409);
        TemplateService.RequireFresh(input.Revision, session.Revision);
        var occurredAt = ValidateWorkoutTime(input.OccurredAt, session, "The timing change");
        var previousEvent = session.LastTimingEventAt ?? session.StartedAt;
        Validation.Require(occurredAt >= previousEvent, "Workout timing changes must be applied in order.", 409);

        if (pause)
        {
            Validation.Require(session.PausedAt is null, "This workout is already paused.", 409);
            session.PausedAt = occurredAt;
            // The rest stops with the workout, at the moment the workout stopped.
            ApplyRestTransition(session, "pause", null, null, null, occurredAt);
        }
        else
        {
            var pausedAt = session.PausedAt;
            Validation.Require(pausedAt is not null, "This workout is not paused.", 409);
            Validation.Require(occurredAt >= pausedAt!.Value, "The resume time must follow the pause start.", 409);
            session.PausedSeconds += RoundedSeconds(occurredAt - pausedAt.Value);
            session.PausedAt = null;
            ApplyRestTransition(session, "resume", null, null, null, occurredAt);
        }

        session.LastTimingEventAt = occurredAt;
        session.Revision++;
        await RecordWorkoutMutation(input.MutationId, id, operation, requestHash, ct, receiptChecked: true);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return await Get(id, ct);
    }

    private static DateTime ResolveFinishedAt(WorkoutSession session, DateTimeOffset? requested)
    {
        if (requested is null)
        {
            var now = DateTime.UtcNow;
            var floor = session.LastTimingEventAt ?? session.StartedAt;
            return now < floor ? floor : now;
        }
        return ValidateWorkoutTime(requested.Value, session, "The finish time");
    }

    private static DateTime ValidateWorkoutTime(DateTimeOffset requested, WorkoutSession session, string label)
    {
        Validation.Require(requested != default, $"{label} is required.");
        var value = requested.UtcDateTime;
        Validation.Require(value >= session.StartedAt, $"{label} cannot be before the workout started.", 409);
        Validation.Require(value <= DateTime.UtcNow.AddMinutes(5), $"{label} cannot be in the future.", 409);
        return value;
    }

    private static long RoundedSeconds(TimeSpan duration)
        => Math.Max(0, (long)Math.Round(duration.TotalSeconds, MidpointRounding.AwayFromZero));
}
