using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// What the later sets of a row say about the sets before them: an earlier effort estimate they
/// contradict, a heavier load they proved, and progress of their own that the first set must not hold back.
public sealed class ProgressionLaterSetTests
{
    private static readonly SetPrescription Plan = Harness.Set(8, 10) with { Rir = "2", TargetRpe = null };
    private static readonly SetPrescription Exact = Harness.Set(8, 8) with { Rir = "2", TargetRpe = null };
    private static readonly SetPrescription Open = new(null, null, null, 90, null, null, null, Rir: "0", RepsText: "AMRAP");

    private static async Task<Guid> Template(Harness h, params SetPrescription[] sets)
    {
        await h.Seed(new SeedExercise("curl", "Curl", "Biceps", "Dumbbell", null, 2.5));
        var id = await h.ExerciseId("curl");
        return (await h.Templates.Create(Harness.Template("Arms", Harness.Exercise(id, "Curl", sets)), null, 1, 0, default)).Id;
    }

    private static async Task Log(Harness h, Guid template, params (double Load, int Reps, string? Rir)[] sets)
    {
        var session = await h.Workouts.Start(template, null, default);
        var exercise = Assert.Single(session.Exercises);
        var inputs = sets.Select((set, index) => new SetInput(set.Load, set.Reps, set.Rir is null ? null : Progression.RpeFromRir(set.Rir),
            true, Id: exercise.Sets[index].Id, Rir: set.Rir)).ToList();
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(exercise.ExerciseId, exercise.Name, null, exercise.Prescription, inputs, Id: exercise.Id)],
            session.Revision, null), default);
        await h.Workouts.Finish(session.Id, null, default);
    }

    private static async Task<List<(double? Load, int? Reps, SetProgressionSuggestion Suggestion)>> Next(
        SetPrescription[] plan, params (double Load, int Reps, string? Rir)[][] sessions)
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var template = await Template(h, plan);
        foreach (var session in sessions) await Log(h, template, session);
        return (await h.Workouts.Start(template, null, default)).Exercises.Single().Sets
            .Select(set => (set.WeightKg, set.Reps, set.Suggestion!)).ToList();
    }

    [Theory]
    [InlineData("1", "3")]
    [InlineData("1", "2")]
    [InlineData("0", "2")]
    public async Task A_first_set_rated_too_hard_keeps_its_load_when_later_sets_did_the_same_reps_at_the_target_effort(string first, string later)
    {
        var sets = await Next([Plan, Plan, Plan], [(50, 8, first), (50, 8, later), (50, 8, later)]);

        Assert.All(sets, set => Assert.Equal(50, set.Load));
        Assert.All(sets, set => Assert.InRange(set.Reps!.Value, 8, 10));
        Assert.Contains("Later sets", sets[0].Suggestion.Reason);
    }

    [Fact]
    public async Task A_first_set_rated_too_hard_still_eases_off_when_no_later_set_did_better()
    {
        var sets = await Next([Plan, Plan], [(50, 8, "0"), (50, 7, "0")]);

        Assert.True(sets[0].Load < 50);
        Assert.True(sets[1].Load <= sets[0].Load);
    }

    [Fact]
    public async Task A_later_set_at_a_slightly_lighter_load_limits_how_far_a_hard_first_set_drops()
    {
        // 100 × 8 to failure alone would give 95. The next set, 97.5 × 8 at the target, shows 97.5 is right.
        var sets = await Next([Exact, Exact], [(100, 8, "0"), (97.5, 8, "2")]);

        Assert.All(sets, set => Assert.Equal((97.5, 8), (set.Load!.Value, set.Reps!.Value)));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("2")]
    public async Task A_cold_first_set_never_pushes_stronger_later_sets_down_to_it(string? rir)
    {
        var plan = Harness.Set(8, 12) with { Rir = "2", TargetRpe = null };
        var sets = await Next([plan, plan, plan], [(50, 8, rir), (50, 11, rir), (50, 11, rir)]);

        Assert.All(sets, set => Assert.Equal(50, set.Load));
        Assert.Equal(11, sets[0].Reps);
        Assert.All(sets.Skip(1), set => Assert.InRange(set.Reps!.Value, 11, 12));
    }

    [Fact]
    public async Task A_heavier_later_set_raises_the_first_set_within_a_limit_and_keeps_its_own_progress()
    {
        var sets = await Next([Plan, Plan], [(50, 8, "2"), (60, 8, "2")]);

        Assert.Equal(57.5, sets[0].Load);
        Assert.Equal(9, sets[0].Reps);
        Assert.Equal(60, sets[1].Load);
        Assert.Equal(9, sets[1].Reps);
        Assert.DoesNotContain("Same load", sets[0].Suggestion.Reason);
        Assert.Contains("heavier", sets[0].Suggestion.Reason);
    }

    [Fact]
    public async Task A_row_ramped_up_is_not_flattened_onto_its_heaviest_set()
    {
        var sets = await Next([Plan, Plan, Plan], [(60, 8, "2"), (65, 8, "2"), (70, 8, "2")]);

        Assert.Equal(67.5, sets[0].Load);
        Assert.Equal(67.5, sets[1].Load);
        Assert.Equal((70, 9), (sets[2].Load!.Value, sets[2].Reps!.Value));
    }

    [Fact]
    public async Task What_a_set_did_last_time_is_reported_as_its_own_result_even_when_a_later_set_raises_it()
    {
        var sets = await Next([Plan, Plan], [(50, 8, "3"), (60, 9, "2")]);

        Assert.True(sets[0].Load > 50);
        Assert.Equal(50, sets[0].Suggestion.PreviousLoadKg);
        Assert.Equal(8, sets[0].Suggestion.PreviousReps);
        Assert.Equal("3", sets[0].Suggestion.PreviousRir);
    }

    [Fact]
    public async Task An_open_final_set_neither_delays_the_straight_sets_nor_stays_behind_them()
    {
        var sets = await Next([Plan, Plan, Open], [(50, 10, "2"), (50, 10, "2"), (50, 15, "0")]);

        Assert.All(sets, set => Assert.Equal(52.5, set.Load));
        Assert.Null(sets[2].Reps);
    }

    [Fact]
    public async Task An_open_final_set_done_lighter_on_purpose_keeps_its_own_load()
    {
        var sets = await Next([Plan, Plan, Open], [(50, 10, "2"), (50, 10, "2"), (40, 15, "0")]);

        Assert.Equal(52.5, sets[0].Load);
        Assert.Equal(40, sets[2].Load);
    }

    private static SetExposure Exposure(double load, int reps, string rir, int daysAgo, double? laterReserve = null)
        => new(Guid.NewGuid(), DateTime.UtcNow.AddDays(-daysAgo), load, reps, null, Rir: rir,
            RepMin: 8, RepMax: 10, TargetRir: "2", HasPrescription: true) { LaterReserve = laterReserve };

    private static SetProgressionSuggestion Suggest(string mode, params SetExposure[] history)
        => Progression.Suggest(Plan, history, mode, new LoadOptions(2.5), now: DateTime.UtcNow);

    [Theory]
    [InlineData(ProgressionModes.Normal, 10)]
    [InlineData(ProgressionModes.Conservative, 9)]
    [InlineData(ProgressionModes.Preservation, 9)]
    public void Extra_reps_shown_by_a_later_set_follow_the_pace_of_the_current_goal(string mode, int expected)
    {
        var result = Suggest(mode, Exposure(50, 8, "1", 3, laterReserve: 5));

        Assert.Equal(50, result.SuggestedLoadKg);
        Assert.Equal(expected, result.SuggestedReps);
    }

    [Fact]
    public void Trading_a_rep_for_the_target_effort_at_the_top_of_the_range_is_not_a_stall()
    {
        // The app itself asks for 9 after 10 at 1 RIR, and for 10 after 9 at 2 RIR.
        var result = Suggest(ProgressionModes.Normal, Exposure(50, 9, "2", 3), Exposure(50, 10, "1", 10),
            Exposure(50, 9, "2", 17), Exposure(50, 10, "1", 24));

        Assert.Equal(50, result.SuggestedLoadKg);
        Assert.Equal(10, result.SuggestedReps);
    }

    [Fact]
    public void Repeating_a_set_a_rep_in_reserve_too_hard_trims_reps_rather_than_the_load()
    {
        var result = Suggest(ProgressionModes.Normal, Exposure(50, 10, "1", 3), Exposure(50, 10, "1", 10), Exposure(50, 10, "1", 17));

        Assert.Equal(50, result.SuggestedLoadKg);
        Assert.Equal(9, result.SuggestedReps);
    }

    [Fact]
    public void Hard_sets_at_climbing_loads_are_not_one_run_of_failures()
    {
        // Only the newest load failed: 55 × 8 at failure allows 52.25 at the target, so 50, not a deload to 40.
        var result = Suggest(ProgressionModes.Normal, Exposure(55, 8, "0", 3), Exposure(50, 8, "1", 10),
            Exposure(45, 8, "1", 17), Exposure(45, 8, "2", 24));

        Assert.Equal(50, result.SuggestedLoadKg);
        Assert.DoesNotContain("Deload", result.Reason);
    }
}
