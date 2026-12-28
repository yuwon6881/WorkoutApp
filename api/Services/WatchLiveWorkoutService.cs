using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// `Week` is the program week, or null for a workout outside a program.
public sealed record WatchNextWorkout(Guid TemplateId, string Name, int? Week, int ExerciseCount);

public sealed record WatchLiveWorkout(string Unit, int RestSeconds, bool TrackRir, string Settings, SessionView? Session, WatchNextWorkout? Next);

/// What a paired watch shows: the open workout, or the one it may start when none is open.
public sealed class WatchLiveWorkoutService(AppDb db, ProgramService programs, WorkoutService workouts)
{
    public async Task<WatchLiveWorkout> Get(CancellationToken ct)
    {
        // The tag is read before everything it covers, the account included: a setting changed in between then
        // shows as a newer tag and is read again. The other way round, an old unit would be kept under a new tag.
        var settings = await WatchActiveTag.Settings(db, await db.Workouts.AnyAsync(workout => workout.Active, ct), ct);
        var user = await db.Users.AsNoTracking().SingleAsync(item => item.Id == db.CurrentUser, ct);
        // workouts.Active already attaches the active gym's resolved load rules via WithLoadGrids.
        var session = await workouts.Active(ct);
        return new WatchLiveWorkout(user.Unit, user.RestSeconds, user.TrackRir, settings, session, session is null ? await Next(ct) : null);
    }

    /// Starts the workout the watch was showing. A device session may start only the next one, so a
    /// workout that is no longer next is refused and the watch reads what is.
    public async Task<WatchLiveWorkout> Start(Guid templateId, Guid mutationId, CancellationToken ct)
    {
        Validation.Require(mutationId != Guid.Empty, "A mutation identifier is required.", 400);
        var (_, next) = await programs.UpNext(ct);
        Validation.Require(next?.Id == templateId, "Your next workout changed. Check it and start again.", 409);
        await workouts.Start(templateId, null, ct, mutationId);
        return await Get(ct);
    }

    private async Task<WatchNextWorkout?> Next(CancellationToken ct)
    {
        var (program, next) = await programs.UpNext(ct);
        return next is null ? null : new WatchNextWorkout(next.Id, next.Name, program is null ? null : next.Week, next.ExerciseCount);
    }
}
