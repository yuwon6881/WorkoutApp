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
}
