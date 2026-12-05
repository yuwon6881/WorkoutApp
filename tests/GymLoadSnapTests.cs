using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// A load carried from history is a starting point in the gym the lifter is in now: a timed carry
/// logged with 23 kg dumbbells starts at a weight this gym actually has.
public sealed class GymLoadSnapTests
{
    private static async Task<(Harness h, Guid carry, Guid template)> Carry(Harness h)
    {
        await h.SignIn();
        await h.Seed(new SeedExercise("carry", "Farmer carry", "Grip", "Dumbbell", null, 1, TrackingMode: TrackingModes.Duration));
        var carry = await h.ExerciseId("carry");
        var template = await h.Templates.Create(Harness.Template("Carry",
            Harness.Exercise(carry, "Farmer carry", Harness.Set(30, 30))), null, 1, 0, default);
        var first = await h.Workouts.Start(template.Id, null, default);
        var exercise = first.Exercises.Single();
        await h.Workouts.Save(first.Id, new SessionInput(null,
            [new SessionExerciseInput(carry, "Farmer carry", null, exercise.Prescription,
                [new SetInput(23, null, null, true, Id: exercise.Sets[0].Id, DurationSeconds: 30)], Id: exercise.Id)], first.Revision, null), default);
        await h.Workouts.Finish(first.Id, null, default);
        return (h, carry, template.Id);
    }

    [Fact]
    public async Task A_timed_start_load_is_a_weight_the_gym_has()
    {
        await using var h = await Harness.Create();
        var (_, carry, template) = await Carry(h);
        Assert.Equal(23, (await h.Workouts.Start(template, null, default)).Exercises.Single().Sets[0].WeightKg);
        await h.Workouts.Discard((await h.Workouts.Active(default))!.Id, default);

        await new ExerciseLoadSettingsService(h.Db).Save(carry, new(null, [20, 22, 24], 0), default);

        Assert.Equal(22, (await h.Workouts.Start(template, null, default)).Exercises.Single().Sets[0].WeightKg);
    }

    [Fact]
    public async Task A_timed_start_load_snaps_to_a_changed_increment()
    {
        await using var h = await Harness.Create();
        var (_, carry, template) = await Carry(h);
        await new ExerciseLoadSettingsService(h.Db).Save(carry, new(5, null, 0), default);

        Assert.Equal(20, (await h.Workouts.Start(template, null, default)).Exercises.Single().Sets[0].WeightKg);
    }

    [Fact]
    public async Task A_timed_swap_start_load_is_a_weight_the_gym_has()
    {
        await using var h = await Harness.Create();
        var (_, carry, _) = await Carry(h);
        await h.Seed(new SeedExercise("hold", "Dead hang", "Grip", "Bodyweight", null, TrackingMode: TrackingModes.Duration));
        var hang = await h.Templates.Create(Harness.Template("Hang", Harness.Exercise(await h.ExerciseId("hold"), "Dead hang", Harness.Set(30, 30))), null, 1, 0, default);
        await new ExerciseLoadSettingsService(h.Db).Save(carry, new(null, [20, 22, 24], 0), default);
        var session = await h.Workouts.Start(hang.Id, null, default);

        var swapped = await h.Workouts.Swap(session.Id, new SessionSubstitutionInput(session.Exercises.Single().Id, carry, "Farmer carry", session.Revision, Guid.NewGuid()), default);

        Assert.Equal(22, swapped.Exercises.Single().Sets[0].WeightKg);
    }
}
