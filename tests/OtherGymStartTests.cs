using Microsoft.EntityFrameworkCore;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// The first time a machine is used at a gym, its sets start from the gym it was last done at, say so,
/// and give way to this gym's own sets from then on.
public sealed class OtherGymStartTests
{
    private sealed record Logged(double Kg, int Reps, string Rir);

    private static GymProfileService Gyms(Harness h) => new(h.Db);

    private static SetPrescription Plan(int min, int max, string rir, string? notes = null) =>
        new(min, max, null, 90, null, null, notes, Rir: rir);

    private static async Task<Guid> Row(Harness h)
    {
        await h.SignIn();
        await h.Seed(new SeedExercise("row", "Plate-Loaded Chest-Supported Row", "Back", "Plate-Loaded Machine", null),
            new SeedExercise("other", "Weight-Stack Leg Curl", "Hamstrings", "Machine", null));
        return await h.ExerciseId("row");
    }

    private static async Task<Guid> Day(Harness h, Guid exercise, params SetPrescription[] sets)
        => (await h.Templates.Create(Harness.Template("Pull", Harness.Exercise(exercise, "Lift", sets)), null, 1, 0, default)).Id;

    private static async Task MoveTo(Harness h, string gym)
    {
        var known = (await Gyms(h).Get(default)).Profiles.SingleOrDefault(x => x.Name == gym);
        known ??= (await Gyms(h).Create(new(gym), default)).Profiles.Single(x => x.Name == gym);
        await Gyms(h).Activate(known.Id, default);
    }

    private static async Task Train(Harness h, Guid day, Guid exercise, int daysAgo, params Logged[] sets)
    {
        var session = await h.Workouts.Start(day, null, default);
        var row = session.Exercises.Single();
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(exercise, "Lift", null, row.Prescription,
                [.. sets.Select((set, index) => new SetInput(set.Kg, set.Reps, 10 - int.Parse(set.Rir), true, Id: row.Sets[index].Id, Rir: set.Rir))], Id: row.Id)],
            session.Revision, null), default);
        await h.Workouts.Finish(session.Id, null, default);
        var finished = DateTime.UtcNow.AddDays(-daysAgo);
        await h.Db.Workouts.Where(x => x.Id == session.Id).ExecuteUpdateAsync(set => set.SetProperty(x => x.FinishedAt, finished));
        h.Db.ChangeTracker.Clear();
    }

    private static async Task<List<SetView>> Sets(Harness h, Guid day)
    {
        var session = await h.Workouts.Start(day, null, default);
        await h.Workouts.Discard(session.Id, default);
        return session.Exercises.Single().Sets;
    }

    [Fact]
    public async Task A_row_last_done_at_another_gym_starts_from_it_for_todays_target()
    {
        await using var h = await Harness.Create();
        var row = await Row(h);
        await MoveTo(h, "Lalaport");
        await Train(h, await Day(h, row, Plan(10, 10, "3"), Plan(10, 10, "3"), Plan(10, 10, "3")), row, 40,
            new(110, 10, "2"), new(110, 9, "1"), new(110, 9, "1"));
        await MoveTo(h, "Ekocheras");

        var sets = await Sets(h, await Day(h, row, Plan(4, 6, "1"), Plan(4, 6, "1")));

        Assert.All(sets, set =>
        {
            // Forty days away: a tenth lighter than the 110 kg last lifted, on this gym's 2.5 kg step.
            Assert.Equal(97.5, set.WeightKg);
            Assert.Equal(4, set.Reps);
            Assert.True(set.Suggestion!.FromOtherGym);
            Assert.Equal(110, set.Suggestion.PreviousLoadKg);
            Assert.Contains("another gym", set.Suggestion.Reason);
        });
    }

    [Fact]
    public async Task This_gyms_own_sets_take_over_and_the_other_gym_keeps_its_own()
    {
        await using var h = await Harness.Create();
        var row = await Row(h);
        var day = await Day(h, row, Plan(8, 10, "2"));
        await MoveTo(h, "Home");
        await Train(h, day, row, 6, new Logged(100, 9, "2"));
        await MoveTo(h, "Hotel");
        var start = (await Sets(h, day))[0];
        Assert.Equal(100, start.WeightKg);
        Assert.Equal(10, start.Reps);

        await Train(h, day, row, 3, new Logged(60, 9, "2"));
        var here = (await Sets(h, day))[0];
        Assert.Equal(60, here.WeightKg);
        Assert.False(here.Suggestion!.FromOtherGym);

        await MoveTo(h, "Home");
        var home = (await Sets(h, day))[0];
        Assert.Equal(100, home.WeightKg);
        Assert.False(home.Suggestion!.FromOtherGym);
    }

    [Fact]
    public async Task Only_the_gym_that_last_trained_it_is_read()
    {
        await using var h = await Harness.Create();
        var row = await Row(h);
        var day = await Day(h, row, Plan(8, 10, "2"));
        await MoveTo(h, "First");
        await Train(h, day, row, 9, new Logged(100, 9, "2"));
        await MoveTo(h, "Second");
        await Train(h, day, row, 5, new Logged(60, 9, "2"));
        await MoveTo(h, "Third");

        Assert.Equal(60, (await Sets(h, day))[0].WeightKg);
        var history = await h.Workouts.PreviousExposures(row, "Lift", default);
        Assert.Equal(60, Assert.Single(history[1]).LoadKg);
    }

    [Fact]
    public async Task The_start_is_a_weight_this_gym_lists()
    {
        await using var h = await Harness.Create();
        var row = await Row(h);
        var day = await Day(h, row, Plan(8, 10, "2"));
        await MoveTo(h, "Home");
        await Train(h, day, row, 4, new Logged(52, 9, "2"));
        await MoveTo(h, "Hotel");
        await new ExerciseLoadSettingsService(h.Db).Save(row, new(null, [40, 47, 54, 61], 0), default);

        Assert.Equal(47, (await Sets(h, day))[0].WeightKg);
    }

    [Fact]
    public async Task A_straight_set_starts_from_the_other_gym_when_only_a_technique_was_done_here()
    {
        await using var h = await Harness.Create();
        var row = await Row(h);
        var straight = await Day(h, row, Plan(8, 10, "2"));
        var tempo = await Day(h, row, Plan(8, 10, "2", "Tempo set"));
        await MoveTo(h, "Home");
        await Train(h, straight, row, 6, new Logged(100, 9, "2"));
        await MoveTo(h, "Hotel");
        await Train(h, tempo, row, 3, new Logged(70, 9, "2"));

        var start = (await Sets(h, straight))[0];
        Assert.Equal(100, start.WeightKg);
        Assert.True(start.Suggestion!.FromOtherGym);
        var own = (await Sets(h, tempo))[0];
        Assert.Equal(70, own.WeightKg);
        Assert.False(own.Suggestion!.FromOtherGym);
    }

    [Fact]
    public async Task A_drop_set_follows_this_gyms_straight_sets_before_another_gyms_drop_sets()
    {
        await using var h = await Harness.Create();
        var row = await Row(h);
        var drop = await Day(h, row, Plan(8, 10, "2", "Drop set"));
        await MoveTo(h, "Home");
        await Train(h, drop, row, 6, new Logged(80, 9, "2"));
        await MoveTo(h, "Hotel");
        await Train(h, await Day(h, row, Plan(8, 10, "2")), row, 3, new Logged(50, 9, "2"));

        var start = (await Sets(h, drop))[0];
        Assert.Equal(50, start.WeightKg);
        Assert.False(start.Suggestion!.FromOtherGym);
    }

    [Fact]
    public async Task An_exercise_swapped_in_starts_from_the_other_gym_too()
    {
        await using var h = await Harness.Create();
        var row = await Row(h);
        await MoveTo(h, "Home");
        await Train(h, await Day(h, row, Plan(8, 10, "2")), row, 4, new Logged(100, 9, "2"));
        await MoveTo(h, "Hotel");
        var session = await h.Workouts.Start(await Day(h, await h.ExerciseId("other"), Plan(8, 10, "2")), null, default);
        Assert.Null(session.Exercises.Single().Sets[0].WeightKg);

        var swapped = await h.Workouts.Swap(session.Id,
            new SessionSubstitutionInput(session.Exercises.Single().Id, row, "Lift", session.Revision, Guid.NewGuid()), default);

        var set = swapped.Exercises.Single().Sets[0];
        Assert.Equal(100, set.WeightKg);
        Assert.True(set.Suggestion!.FromOtherGym);
    }

    [Fact]
    public async Task A_movement_never_done_anywhere_still_starts_blank()
    {
        await using var h = await Harness.Create();
        var row = await Row(h);
        var start = (await Sets(h, await Day(h, row, Plan(8, 10, "2"))))[0];
        Assert.Null(start.WeightKg);
        Assert.False(start.Suggestion!.FromOtherGym);
        Assert.StartsWith("No comparable completed set found", start.Suggestion.Reason);
    }
}
