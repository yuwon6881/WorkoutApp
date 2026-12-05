using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// The active workout carries the load grid it is logged against (the active gym's increment and
/// available weights), so a client recovering it offline, with no catalog, still steps, snaps and
/// re-aims against the same weights the server suggested from.
public sealed class SessionLoadContextTests
{
    private static async Task<(Harness h, Guid curl, Guid template)> Arms(Harness h)
    {
        await h.SignIn();
        await h.Seed(new SeedExercise("curl", "Curl", "Biceps", "Dumbbell", null, 2));
        var curl = await h.ExerciseId("curl");
        var template = await h.Templates.Create(Harness.Template("Arms",
            Harness.Exercise(curl, "Curl", Harness.Set(10, 15))), null, 1, 0, default);
        return (h, curl, template.Id);
    }

    [Fact]
    public async Task The_active_workout_carries_the_gym_load_grid_on_every_read()
    {
        await using var h = await Harness.Create();
        var (_, curl, template) = await Arms(h);
        await new ExerciseLoadSettingsService(h.Db).Save(curl, new(null, [10, 15, 20, 22, 26], 0), default);

        var started = await h.Workouts.Start(template, null, default);
        Assert.Equal([10, 15, 20, 22, 26], started.Exercises.Single().AvailableLoadsKg);
        var active = await h.Workouts.Active(default);
        Assert.Equal([10, 15, 20, 22, 26], active!.Exercises.Single().AvailableLoadsKg);
        Assert.NotNull(active.Exercises.Single().LoadStepKg);
    }

    [Fact]
    public async Task Settings_changed_elsewhere_reach_the_open_workout_on_its_next_read()
    {
        await using var h = await Harness.Create();
        var (_, curl, template) = await Arms(h);
        var started = await h.Workouts.Start(template, null, default);
        Assert.Equal(2, started.Exercises.Single().LoadStepKg);

        await new ExerciseLoadSettingsService(h.Db).Save(curl, new(1.25, null, 0), default);

        var refreshed = await h.Workouts.Get(started.Id, default);
        Assert.Equal(1.25, refreshed.Exercises.Single().LoadStepKg);
        // The start-time suggestion snapshot is untouched: only untouched pending sets re-aim on the client.
        Assert.Equal(started.Exercises.Single().Sets[0].WeightKg, refreshed.Exercises.Single().Sets[0].WeightKg);
    }

    [Fact]
    public async Task A_finished_workout_carries_no_load_grid()
    {
        await using var h = await Harness.Create();
        var (_, _, template) = await Arms(h);
        var started = await h.Workouts.Start(template, null, default);
        var exercise = started.Exercises.Single();
        await h.Workouts.Save(started.Id, new SessionInput(null,
            [new SessionExerciseInput(exercise.ExerciseId, "Curl", null, exercise.Prescription,
                [new SetInput(20, 12, 8, true, Id: exercise.Sets[0].Id)], Id: exercise.Id)], started.Revision, null), default);
        var finished = await h.Workouts.Finish(started.Id, null, default);
        Assert.Null(finished.Exercises.Single().LoadStepKg);
    }
}
