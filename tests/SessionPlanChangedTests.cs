using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// A device skips the finish review when the workout says its plan is unchanged, so the flag may never stay
/// false for a change the review would have offered to carry forward.
public sealed class SessionPlanChangedTests
{
    private static SetPrescription Working() => new(8, 10, 8, 90, null, null, null);

    private static async Task<(Harness h, SessionView session)> Start()
    {
        var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench", "Chest", "Barbell", null), new SeedExercise("press", "Press", "Chest", "Barbell", null));
        var bench = await h.ExerciseId("bench");
        var day = new ProgramWorkoutInput(1, "W1", "Push", null, [Harness.Exercise(null, "Bench", [Working(), Working()]) with { ExerciseId = bench }]);
        var program = await h.Programs.Create(new ProgramInput("Program", [day, day with { Week = 2, Name = "W2" }]), true, null, default);
        return (h, await h.Workouts.Start(program.Workouts.Single(d => d.Week == 1).Id, null, default));
    }

    private static Task<SessionView> Save(Harness h, SessionView session, Func<SessionExerciseInput, SessionExerciseInput> change)
    {
        var row = session.Exercises.Single();
        var input = new SessionExerciseInput(row.ExerciseId, row.Name, row.Note, row.Prescription,
            row.Sets.Select(set => new SetInput(set.WeightKg, set.Reps, set.Rpe, set.Done, set.Warmup, Id: set.Id)).ToList(),
            row.SequenceGroup, Id: row.Id, RestSeconds: row.RestSeconds);
        return h.Workouts.Save(session.Id, new SessionInput(null, [change(input)], session.Revision, null), default);
    }

    [Fact]
    public async Task Logging_the_plan_as_written_leaves_it_unchanged()
    {
        var (h, session) = await Start();
        await using var _ = h;
        Assert.False(session.PlanChanged);
        var logged = await Save(h, session, row => row with { Sets = row.Sets.Select(set => set with { WeightKg = 60, Reps = 8, Rpe = 8, Done = true }).ToList() });
        Assert.False(logged.PlanChanged);
        Assert.Empty((await h.Workouts.PreviewFinishPlan(session.Id, default)).Options ?? []);
    }

    [Fact]
    public async Task Every_kind_of_plan_change_is_noticed()
    {
        var changes = new Dictionary<string, Func<SessionExerciseInput, SessionExerciseInput>>
        {
            ["rest"] = row => row with { RestSeconds = 150 },
            ["note"] = row => row with { Note = "Pause each rep" },
            ["set added"] = row => row with { Prescription = [.. row.Prescription, Working()], Sets = [.. row.Sets, new SetInput(null, null, null, false)] },
            ["set removed"] = row => row with { Prescription = [row.Prescription[0]], Sets = [row.Sets[0]] },
            ["set swapped for a new one"] = row => row with { Sets = [row.Sets[0], new SetInput(null, null, null, false)] },
            ["warm-up"] = row => row with { Prescription = [row.Prescription[0] with { Warmup = true }, row.Prescription[1]], Sets = [row.Sets[0] with { Warmup = true }, row.Sets[1]] },
            ["target reps"] = row => row with { Prescription = [row.Prescription[0] with { RepMin = 5, RepMax = 6 }, row.Prescription[1]] }
        };
        foreach (var (name, change) in changes)
        {
            var (h, session) = await Start();
            await using var _ = h;
            Assert.True((await Save(h, session, change)).PlanChanged, name);
        }
    }

    [Fact]
    public async Task Only_an_open_program_workout_says_either_way()
    {
        var (h, session) = await Start();
        await using var _ = h;
        var logged = await Save(h, session, row => row with { Sets = row.Sets.Select(set => set with { WeightKg = 60, Reps = 8, Done = true }).ToList() });
        await h.Workouts.Finish(session.Id, logged.Revision, default);
        Assert.Null((await h.Workouts.Get(session.Id, default))!.PlanChanged);
    }
}
