using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class WorkoutQatRegressionTests
{
    [Fact]
    public async Task Custom_exercise_uses_supported_labels_and_keeps_blank_fields_optional()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var service = new ExerciseService(h.Db);
        var input = new CustomExerciseInput("My lift", "Chest", "Barbell");
        await Assert.ThrowsAsync<DomainException>(() => service.Create(input with { Muscle = "Wings" }, default));
        await Assert.ThrowsAsync<DomainException>(() => service.Create(input with { Equipment = "Spaceship" }, default));
        await Assert.ThrowsAsync<DomainException>(() => service.Create(input with { SecondaryMuscles = ["Wings"] }, default));
        var result = await service.Create(input with { Muscle = " chest ", Equipment = null }, default);
        Assert.Equal("Chest", result.Muscle);
        Assert.Empty(result.Equipment);
    }

    [Fact]
    public async Task Template_creation_replays_one_row_and_update_requires_a_revision()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var input = Harness.Template("Workout", Harness.Exercise(null, "Press", Harness.Set(8, 10) with { Rir = "1-2" }))
            with { IdempotencyId = Guid.NewGuid() };
        var created = await h.Templates.Create(input, null, 1, 0, default);
        var replay = await h.Templates.Create(input, null, 1, 0, default);
        Assert.Equal(created.Id, replay.Id);
        Assert.Equal(1, await h.Db.Templates.CountAsync());
        var mismatch = await Assert.ThrowsAsync<DomainException>(() =>
            h.Templates.Create(input with { Name = "Different" }, null, 1, 0, default));
        Assert.Equal(409, mismatch.Status);

        var update = input with { Name = "Updated", IdempotencyId = null };
        var missing = await Assert.ThrowsAsync<DomainException>(() => h.Templates.Update(created.Id, update, default));
        Assert.Equal(400, missing.Status);
        var stale = await Assert.ThrowsAsync<DomainException>(() =>
            h.Templates.Update(created.Id, update with { Revision = created.Revision + 1 }, default));
        Assert.Equal(409, stale.Status);
        var updated = await h.Templates.Update(created.Id, update with { Revision = created.Revision }, default);
        Assert.Equal("Updated", updated.Name);
    }

    [Fact]
    public async Task Template_rejects_an_unrecognized_rir_and_overlong_tempo()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var set = Harness.Set(8, 10);
        foreach (var invalid in new[] { set with { Rir = "banana" }, set with { Tempo = new string('x', 25) } })
        {
            var input = Harness.Template("Workout", Harness.Exercise(null, "Press", invalid));
            await Assert.ThrowsAsync<DomainException>(() => h.Templates.Create(input, null, 1, 0, default));
        }
    }

    [Fact]
    public async Task A_newly_completed_set_requires_earlier_sets_to_be_logged()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var set = Harness.Set(8, 10);
        var template = await h.Templates.Create(Harness.Template("Workout", Harness.Exercise(null, "Press", set, set)),
            null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        var exercise = session.Exercises.Single();
        var sets = exercise.Sets;
        JsonElement Complete(int revision) => JsonSerializer.SerializeToElement(new { revision, reps = 8, done = true });
        await Assert.ThrowsAsync<DomainException>(() => h.Workouts.PatchSet(session.Id, sets[1].Id, Complete(session.Revision), default));

        var first = await h.Workouts.PatchSet(session.Id, sets[0].Id, Complete(session.Revision), default);
        var second = await h.Workouts.PatchSet(session.Id, sets[1].Id, Complete(first.Revision), default);
        Assert.All(second.Exercises.Single().Sets, row => Assert.True(row.Done));
    }
}
