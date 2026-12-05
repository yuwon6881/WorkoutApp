using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// An exercise the program never linked to the library still names its equipment: a cable row
/// logged at home must not set the hotel's cable stack, while a goblet squat carries everywhere.
public sealed class UnlinkedGymHistoryTests
{
    private static GymProfileService Gyms(Harness h) => new(h.Db);

    [Fact]
    public async Task Unlinked_machine_history_stays_at_its_gym_and_free_weights_carry()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var template = await h.Templates.Create(Harness.Template("Pull",
            Harness.Exercise(null, "Seated cable row", Harness.Set(10, 12)),
            Harness.Exercise(null, "Goblet squat", Harness.Set(10, 12))), null, 1, 0, default);
        var first = await h.Workouts.Start(template.Id, null, default);
        await h.Workouts.Save(first.Id, new SessionInput(null, first.Exercises.Select(e =>
            new SessionExerciseInput(null, e.Name, null, e.Prescription, [new SetInput(50, 12, 8, true, Id: e.Sets[0].Id)], Id: e.Id)).ToList(),
            first.Revision, null), default);
        await h.Workouts.Finish(first.Id, null, default);

        var home = (await Gyms(h).Get(default)).ActiveId;
        var hotel = (await Gyms(h).Create(new("Hotel"), default)).Profiles.Single(x => x.Name == "Hotel").Id;
        await Gyms(h).Activate(hotel, default);
        var away = await h.Workouts.Start(template.Id, null, default);
        Assert.Null(away.Exercises.Single(e => e.Name == "Seated cable row").Sets[0].Suggestion?.SourceSessionId);
        Assert.Equal(first.Id, away.Exercises.Single(e => e.Name == "Goblet squat").Sets[0].Suggestion?.SourceSessionId);
        await h.Workouts.Discard(away.Id, default);

        await Gyms(h).Activate(home, default);
        var back = await h.Workouts.Start(template.Id, null, default);
        Assert.Equal(first.Id, back.Exercises.Single(e => e.Name == "Seated cable row").Sets[0].Suggestion?.SourceSessionId);
    }
}
