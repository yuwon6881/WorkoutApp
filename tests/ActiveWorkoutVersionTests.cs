using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class ActiveWorkoutVersionTests
{
    [Fact]
    public async Task Version_is_empty_without_an_open_workout()
    {
        await using var h = await Harness.Create();
        await h.SignIn();

        Assert.Equal(new ActiveWorkoutVersion(null, null), await h.Workouts.ActiveVersion(default));
    }

    [Fact]
    public async Task Version_moves_when_another_device_logs_a_set()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null));
        var bench = await h.ExerciseId("bench");
        var template = await h.Templates.Create(new TemplateInput("Push", "Chest", null,
            [new TemplateExerciseInput(bench, "Bench press", null, [new SetPrescription(8, 10, 8, 90, null, null, null)])],
            null, null), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);

        Assert.Equal(new ActiveWorkoutVersion(session.Id, session.Revision), await h.Workouts.ActiveVersion(default));

        var unchanged = await h.Workouts.ActiveVersion(default, session.Id, session.Revision);
        Assert.Null(unchanged.Session);

        using var patch = JsonDocument.Parse($$"""
            {"revision":{{session.Revision}},"mutationId":"{{Guid.NewGuid()}}","weightKg":60,"reps":8,"done":true}
            """);
        var logged = await h.Workouts.PatchSet(session.Id, session.Exercises.Single().Sets.Single().Id,
            patch.RootElement.Clone(), default);

        var afterSet = await h.Workouts.ActiveVersion(default);
        Assert.True(afterSet.Revision > session.Revision);
        Assert.Equal(logged.Revision, afterSet.Revision);

        var inline = await h.Workouts.ActiveVersion(default, session.Id, session.Revision);
        Assert.NotNull(inline.Session);
        Assert.Equal(logged.Revision, inline.Session!.Revision);
        Assert.True(inline.Session.Exercises.Single().Sets.Single().Done);
    }

    [Fact]
    public async Task A_wait_answers_at_once_when_the_device_is_behind_and_ends_unchanged_when_it_is_not()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var session = await h.Workouts.Start(null, "Push", default);
        var current = new ActiveWorkoutVersion(session.Id, session.Revision);

        var behind = h.Workouts.ActiveVersionAfter(null, null, TimeSpan.FromSeconds(15), default, default);
        Assert.Equal(current, await behind.WaitAsync(TimeSpan.FromSeconds(2)));
        Assert.Equal(current, await h.Workouts.ActiveVersionAfter(session.Id, session.Revision, TimeSpan.FromMilliseconds(300), default, default));
        // A server shutting down for a deploy lets go of the devices waiting on it.
        using var stopping = new CancellationTokenSource(200);
        Assert.Equal(current, await h.Workouts.ActiveVersionAfter(session.Id, session.Revision, TimeSpan.FromSeconds(15), stopping.Token, default).WaitAsync(TimeSpan.FromSeconds(2)));
    }

    [Fact]
    public async Task Focus_uses_last_writer_wins_without_bumping_revision_and_wakes_waiters()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(
            new SeedExercise("bench", "Bench press", "Chest", "Barbell", null),
            new SeedExercise("row", "Barbell row", "Back", "Barbell", null));
        var bench = await h.ExerciseId("bench");
        var row = await h.ExerciseId("row");
        var template = await h.Templates.Create(new TemplateInput("Upper", "Upper", null,
            [
                new TemplateExerciseInput(bench, "Bench press", null, [new SetPrescription(8, 10, 8, 90, null, null, null)]),
                new TemplateExerciseInput(row, "Barbell row", null, [new SetPrescription(8, 10, 8, 90, null, null, null)])
            ],
            null, null), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        var benchId = session.Exercises[0].Id;
        var rowId = session.Exercises[1].Id;

        var t1 = DateTimeOffset.UtcNow.AddSeconds(-10);
        var t2 = DateTimeOffset.UtcNow.AddSeconds(-5);
        var first = await h.Workouts.SetActiveExercise(session.Id, new WorkoutFocusInput(rowId, t2), default);
        Assert.Equal(rowId, first.ActiveExerciseId);
        Assert.NotNull(first.ActiveExerciseUpdatedAt);

        // An older focus from another device (e.g. switched offline earlier) does not overwrite the newer one.
        var stale = await h.Workouts.SetActiveExercise(session.Id, new WorkoutFocusInput(benchId, t1), default);
        Assert.Equal(rowId, stale.ActiveExerciseId);
        Assert.Equal(first.ActiveExerciseUpdatedAt, stale.ActiveExerciseUpdatedAt);

        // Revision is untouched so pending set saves and finishes never conflict over tab switches.
        var active = await h.Workouts.Active(default);
        Assert.Equal(session.Revision, active!.Revision);
        Assert.Equal(rowId, active.ActiveExerciseId);
        Assert.Equal(first.ActiveExerciseUpdatedAt, active.ActiveExerciseUpdatedAt);

        // A future client timestamp is clamped to server time so it cannot lock out subsequent switches.
        var clamped = await h.Workouts.SetActiveExercise(session.Id, new WorkoutFocusInput(benchId, DateTimeOffset.UtcNow.AddHours(2)), default);
        Assert.Equal(benchId, clamped.ActiveExerciseId);
        Assert.True(clamped.ActiveExerciseUpdatedAt <= DateTime.UtcNow.AddSeconds(1));

        // Held ActiveVersionAfter wakes immediately on a newer focus without loading the full session.
        var waitTask = h.Workouts.ActiveVersionAfter(session.Id, session.Revision, TimeSpan.FromSeconds(15), default, default,
            sinceFocusAt: clamped.ActiveExerciseUpdatedAt);
        await Task.Delay(50);
        var moved = await h.Workouts.SetActiveExercise(session.Id, new WorkoutFocusInput(rowId, null), default);
        var woken = await waitTask.WaitAsync(TimeSpan.FromSeconds(2));
        Assert.Equal(session.Id, woken.Id);
        Assert.Equal(session.Revision, woken.Revision);
        Assert.Null(woken.Session);
        Assert.Equal(rowId, woken.ActiveExerciseId);
        Assert.Equal(moved.ActiveExerciseUpdatedAt, woken.ActiveExerciseUpdatedAt);
    }

    [Fact]
    public async Task A_focus_on_a_removed_exercise_is_not_reported_and_does_not_wake_waiters()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null));
        var bench = await h.ExerciseId("bench");
        var template = await h.Templates.Create(new TemplateInput("Push", "Chest", null,
            [new TemplateExerciseInput(bench, "Bench press", null, [new SetPrescription(8, 10, 8, 90, null, null, null)])],
            null, null), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        var focus = await h.Workouts.SetActiveExercise(session.Id, new WorkoutFocusInput(session.Exercises[0].Id, null), default);

        // An exercise removed later leaves its id on the workout row.
        var stored = await h.Db.Workouts.SingleAsync(w => w.Id == session.Id);
        stored.ActiveExerciseId = Guid.NewGuid();
        await h.Db.SaveChangesAsync();

        var current = await h.Workouts.ActiveVersion(default, session.Id, session.Revision);
        Assert.Null(current.ActiveExerciseId);
        Assert.Null(current.ActiveExerciseUpdatedAt);
        Assert.Null((await h.Workouts.Active(default))!.ActiveExerciseId);

        // A device that never saw the focus is not answered at once over a focus it cannot show.
        using var stopping = new CancellationTokenSource(300);
        var held = await h.Workouts.ActiveVersionAfter(session.Id, session.Revision, TimeSpan.FromSeconds(15), stopping.Token, default,
            sinceFocusAt: focus.ActiveExerciseUpdatedAt!.Value.AddSeconds(-30)).WaitAsync(TimeSpan.FromSeconds(2));
        Assert.True(stopping.IsCancellationRequested);
        Assert.Null(held.ActiveExerciseId);
    }
}
