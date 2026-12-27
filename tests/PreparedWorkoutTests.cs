using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class PreparedWorkoutTests
{
    [Fact]
    public async Task Finishing_a_prepared_program_day_completes_the_original_run_day()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var program = await h.Programs.Create(new ProgramInput("Training block",
            [new ProgramWorkoutInput(1, "Day one", null, null,
                [Harness.Exercise(null, "Practice exercise", Harness.Set(8, 8))])]), true, null, default);
        var day = (await h.Programs.Launch(default)).Next!;
        var prepared = await h.Workouts.PrepareWorkout(day.Id, default);
        var started = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default);
        Assert.Equal(program.Id, started.ProgramId);
        var exercise = Assert.Single(started.Exercises);
        var logged = await h.Workouts.Save(started.Id, new SessionInput(null,
            [new SessionExerciseInput(null, exercise.Name, exercise.Note, exercise.Prescription,
                [new SetInput(25, 8, 8, true, Id: exercise.Sets.Single().Id)], Id: exercise.Id)], started.Revision, Guid.NewGuid()), default);
        await h.Workouts.Finish(logged.Id, logged.Revision, default);
        var progress = await h.Db.ProgramDayProgresses.SingleAsync(row => row.TemplateId == day.Id);
        Assert.Equal(ProgramDayStatus.Completed, progress.Status);
    }

    [Fact]
    public async Task Prepared_workout_has_stable_rows_and_supports_late_idempotent_start_and_finish()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var template = await Template(h);
        var prepared = await h.Workouts.PrepareWorkout(template.Id, default);
        var original = prepared.Session;
        Assert.Null(await h.Workouts.Active(default));
        Assert.Empty(await h.Db.SessionExercises.ToListAsync());
        Assert.Empty(await h.Db.Sets.ToListAsync());

        var startedAt = DateTime.UtcNow.AddSeconds(-1);
        var started = await h.Workouts.StartPreparedWorkout(original.Id, startedAt, default);
        Assert.Equal(startedAt, started.StartedAt);
        Assert.Equal(template.Id, started.TemplateId);
        var exercise = Assert.Single(started.Exercises);
        Assert.Equal(original.Exercises.Single().Id, exercise.Id);
        Assert.Equal(original.Exercises.Single().Sets.Single().Id, exercise.Sets.Single().Id);
        Assert.Equal(started.StartedAt, (await h.Workouts.StartPreparedWorkout(original.Id, startedAt, default)).StartedAt);

        var logged = await h.Workouts.Save(started.Id, new SessionInput(null,
            [new SessionExerciseInput(null, exercise.Name, exercise.Note, exercise.Prescription,
                [new SetInput(25, 8, 8, true, Id: exercise.Sets.Single().Id)], Id: exercise.Id)], started.Revision, Guid.NewGuid()), default);
        await h.Workouts.Finish(logged.Id, logged.Revision, default);
        var replayed = await h.Workouts.StartPreparedWorkout(original.Id, startedAt, default);
        Assert.False(replayed.Active);
        Assert.Equal(25, replayed.Exercises.Single().Sets.Single().WeightKg);
        Assert.Single(await h.Db.Workouts.ToListAsync());
    }

    [Fact]
    public async Task Prepared_workout_respects_account_and_active_session_and_detaches_changed_plan()
    {
        await using var h = await Harness.Create();
        var owner = await h.SignIn();
        var template = await Template(h);
        var prepared = await h.Workouts.PrepareWorkout(template.Id, default);
        await h.SignIn("bob");
        await Assert.ThrowsAsync<DomainException>(() => h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default));
        h.Db.CurrentUser = owner.Id;

        var remote = await h.Workouts.Start(null, "Already open", default);
        await Assert.ThrowsAsync<DomainException>(() => h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default));
        Assert.Equal(remote.Id, (await h.Workouts.Active(default))!.Id);
        await h.Workouts.Discard(remote.Id, default);
        var changed = await h.Db.Templates.SingleAsync(row => row.Id == template.Id);
        changed.Revision++;
        await h.Db.SaveChangesAsync();

        var synced = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default);
        Assert.Null(synced.TemplateId);
        Assert.Null(synced.ProgramId);
        Assert.Single(synced.Exercises);
    }

    [Fact]
    public async Task An_offline_start_replaces_the_empty_workout_left_by_a_start_nobody_got_an_answer_to()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Programs.Create(new ProgramInput("Training block",
            [new ProgramWorkoutInput(1, "Day one", null, null,
                [Harness.Exercise(null, "Practice exercise", Harness.Set(8, 8))])]), true, null, default);
        var day = (await h.Programs.Launch(default)).Next!;
        var prepared = await h.Workouts.PrepareWorkout(day.Id, default);
        var lost = Guid.NewGuid();
        var twin = await h.Workouts.Start(day.Id, null, default, lost);

        var started = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default, lost);

        Assert.Equal(prepared.Session.Id, started.Id);
        Assert.True(started.Active);
        // It takes the program day over too, so finishing it still completes that day.
        Assert.Equal(day.Id, started.TemplateId);
        Assert.DoesNotContain(await h.Db.Workouts.AsNoTracking().ToListAsync(), row => row.Id == twin.Id);
        Assert.Single(await h.Db.Workouts.AsNoTracking().ToListAsync());
        Assert.Single(await h.Db.SessionExercises.AsNoTracking().ToListAsync());
        // The same request again, after its own answer was lost, changes nothing.
        Assert.Equal(started.Id, (await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default, lost)).Id);
    }

    [Fact]
    public async Task An_offline_start_never_replaces_a_workout_that_was_used_or_started_by_something_else()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var template = await Template(h);
        var prepared = await h.Workouts.PrepareWorkout(template.Id, default);
        var lost = Guid.NewGuid();
        var open = await h.Workouts.Start(template.Id, null, default, lost);

        async Task Refused(Guid? named)
        {
            var refusal = await Assert.ThrowsAsync<DomainException>(
                () => h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default, named));
            Assert.Equal(409, refusal.Status);
            Assert.Equal(open.Id, (await h.Workouts.Active(default))!.Id);
        }

        await Refused(null);
        await Refused(Guid.NewGuid());
        // A set typed on the watch, even one not logged yet, makes it a workout somebody is doing.
        var exercise = Assert.Single(open.Exercises);
        await h.Workouts.Save(open.Id, new SessionInput(null,
            [new SessionExerciseInput(null, exercise.Name, exercise.Note, exercise.Prescription,
                [new SetInput(25, 8, 8, false, Id: exercise.Sets.Single().Id)], Id: exercise.Id)], open.Revision, Guid.NewGuid()), default);
        await Refused(lost);
    }

    [Fact]
    public async Task Discarding_a_prepared_workout_before_start_prevents_a_delayed_sync_from_opening_it()
    {
        await using var h = await Harness.Create();
        var owner = await h.SignIn();
        var template = await Template(h);
        var prepared = await h.Workouts.PrepareWorkout(template.Id, default);

        await h.SignIn("bob");
        var wrongUser = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Discard(prepared.Session.Id, default));
        Assert.Equal(404, wrongUser.Status);
        h.Db.CurrentUser = owner.Id;

        await h.Workouts.Discard(prepared.Session.Id, default);
        Assert.Empty(await h.Db.PreparedWorkouts.ToListAsync());

        var lateStart = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default));
        Assert.Equal(410, lateStart.Status);
        Assert.Null(await h.Workouts.Active(default));
    }

    [Fact]
    public async Task Prepared_workout_records_active_gym_so_cable_progression_carries_forward()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("pushdown", "Tricep Pushdown", "Triceps", "Cable", null, 2.5));
        var pushdown = await h.ExerciseId("pushdown");
        var template = await h.Templates.Create(Harness.Template("Push",
            Harness.Exercise(pushdown, "Tricep Pushdown", Harness.Set(10, 12))), null, 1, 0, default);

        var prepared = await h.Workouts.PrepareWorkout(template.Id, default);
        var started = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default);
        var exercise = Assert.Single(started.Exercises);
        var logged = await h.Workouts.Save(started.Id, new SessionInput(null,
            [new SessionExerciseInput(pushdown, exercise.Name, exercise.Note, exercise.Prescription,
                [new SetInput(25, 12, 8, true, Id: exercise.Sets.Single().Id)], Id: exercise.Id)], started.Revision, Guid.NewGuid()), default);
        await h.Workouts.Finish(logged.Id, logged.Revision, default);

        var next = await h.Workouts.Start(template.Id, null, default);
        var set = Assert.Single(next.Exercises.Single().Sets);
        Assert.Equal(27.5, set.WeightKg);
        Assert.Equal(started.Id, set.Suggestion?.SourceSessionId);
    }

    private static Task<TemplateView> Template(Harness h) => h.Templates.Create(Harness.Template("Solo workout",
        Harness.Exercise(null, "Practice exercise", Harness.Set(8, 10))), null, 1, 0, default);
}
