using Microsoft.EntityFrameworkCore;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class PrescriptionProgressionSessionTests
{
    private static async Task<Guid> Template(Harness h, params SetPrescription[] prescription)
    {
        await h.Seed(new SeedExercise("curl", "Curl", "Biceps", "Dumbbell", null, 2.5));
        var id = await h.ExerciseId("curl");
        var template = await h.Templates.Create(Harness.Template("Arms",
            Harness.Exercise(id, "Curl", prescription)), null, 1, 0, default);
        return template.Id;
    }

    private static async Task Log(Harness h, SessionView session, double load, int reps, double? rpe, string? rir = null)
    {
        var exercise = Assert.Single(session.Exercises);
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(exercise.ExerciseId, exercise.Name, null, exercise.Prescription,
                [new SetInput(load, reps, rpe, true, Id: exercise.Sets[0].Id, Rir: rir)], Id: exercise.Id)],
            session.Revision, null), default);
        await h.Workouts.Finish(session.Id, null, default);
    }

    [Fact]
    public async Task Large_step_transition_survives_finish_and_rebuilds_next_session()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var template = await Template(h, Harness.Set(10, 15));
        var first = await h.Workouts.Start(template, null, default);
        await Log(h, first, 12.5, 15, 8);
        var next = await h.Workouts.Start(template, null, default);
        var set = Assert.Single(next.Exercises.Single().Sets);
        Assert.Equal(15, set.WeightKg);
        Assert.Equal(7, set.Reps);
        Assert.Equal(first.Id, set.Suggestion!.SourceSessionId);
        Assert.True(set.Suggestion.IsRepRangeTransition);
        Assert.False(set.Done);
        // History fills in the program's reserve with the load and reps, without rating the set as done.
        Assert.Equal(8, set.Rpe);
        Assert.Equal(10, next.Exercises.Single().Prescription[0].RepMin);
        await Log(h, next, 15, 7, 8);
        var third = await h.Workouts.Start(template, null, default);
        var rebuilding = Assert.Single(third.Exercises.Single().Sets);
        Assert.Equal(15, rebuilding.WeightKg);
        Assert.Equal(8, rebuilding.Reps);
        Assert.True(rebuilding.Suggestion!.IsRepRangeTransition);
    }

    private static async Task LogSets(Harness h, SessionView session, params (double Load, int Reps, string? Rir)[] sets)
    {
        var exercise = Assert.Single(session.Exercises);
        var inputs = sets.Select((set, index) =>
            new SetInput(set.Load, set.Reps, Progression.RpeFromRir(set.Rir), true, Id: exercise.Sets[index].Id, Rir: set.Rir)).ToList();
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(exercise.ExerciseId, exercise.Name, null, exercise.Prescription, inputs, Id: exercise.Id)],
            session.Revision, null), default);
        await h.Workouts.Finish(session.Id, null, default);
    }

    [Theory]
    [InlineData(50, 15, "2", null, 50, 13)]
    [InlineData(50, 15, "0", null, 50, 13)]
    [InlineData(47.5, 15, "2", null, 50, 12)]
    [InlineData(50, 12, "4", null, 50, 13)]
    [InlineData(50, 15, "2", "partials", 47.5, 10)]
    public async Task Later_reps_at_the_same_resistance_can_outweigh_an_earlier_low_reserve_estimate(
        double laterLoad, int laterReps, string laterRir, string? laterTechnique, double nextLoad, int nextReps)
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var plan = Harness.Set(10, 15);
        var template = await Template(h, plan, plan with { Notes = laterTechnique });
        var first = await h.Workouts.Start(template, null, default);
        await LogSets(h, first, (50, 10, "1"), (laterLoad, laterReps, laterRir));

        var exercise = (await h.Workouts.Start(template, null, default)).Exercises.Single();
        Assert.Equal(nextLoad, exercise.Sets[0].WeightKg);
        Assert.Equal(nextReps, exercise.Sets[0].Reps);
        if (nextLoad == 50)
        {
            Assert.Contains("Later sets", exercise.Sets[0].Suggestion!.Reason);
            // The later set never climbs past the first, nor drops below what it did at its target effort.
            Assert.Equal(50, exercise.Sets[1].WeightKg);
            if (laterLoad == 50 && laterRir != "0") Assert.True(exercise.Sets[1].Reps >= laterReps);
            else Assert.True(exercise.Sets[1].Reps <= nextReps);
        }
        var history = await h.Workouts.PreviousExposures(exercise.ExerciseId, exercise.Name, default);
        Assert.Equal("1", history[1][0].Rir);
        Assert.Equal(10, history[1][0].Reps);
        Assert.Equal(nextLoad == 50 ? null : 1d, history[2][0].PriorOvershoot);
    }

    [Fact]
    public async Task Repeated_same_load_evidence_can_earn_one_step_for_an_exact_rep_target()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var template = await Template(h, Harness.Set(10, 10), Harness.Set(10, 10));
        await LogSets(h, await h.Workouts.Start(template, null, default), (50, 10, "1"), (50, 15, "2"));

        var confirm = await h.Workouts.Start(template, null, default);
        Assert.Equal(50, confirm.Exercises.Single().Sets[0].WeightKg);
        await LogSets(h, confirm, (50, 10, "1"), (50, 15, "2"));

        var next = (await h.Workouts.Start(template, null, default)).Exercises.Single().Sets[0];
        Assert.Equal(52.5, next.WeightKg);
        Assert.Equal(10, next.Reps);
    }

    [Fact]
    public async Task A_set_prescribed_like_the_set_before_it_never_starts_heavier_than_it()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var template = await Template(h, Harness.Set(8, 8), Harness.Set(8, 8));
        await LogSets(h, await h.Workouts.Start(template, null, default), (20, 8, "2"), (20, 8, "2"));
        // The first set went to failure, so it is re-aimed lighter; the second repeated its reps unrated,
        // which does not show it had more left.
        await LogSets(h, await h.Workouts.Start(template, null, default), (20, 8, "0"), (20, 8, null));

        var sets = (await h.Workouts.Start(template, null, default)).Exercises.Single().Sets;
        Assert.True(sets[0].WeightKg < 20);
        // Back-off and straight sets do not climb within a row.
        Assert.Equal(sets[0].WeightKg, sets[1].WeightKg);
        Assert.Contains("set before it", sets[1].Suggestion!.Reason);
    }

    [Fact]
    public async Task A_second_set_dip_after_the_first_set_overshot_its_target_holds_the_load()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var template = await Template(h, Harness.Set(8, 10), Harness.Set(8, 10));
        await LogSets(h, await h.Workouts.Start(template, null, default), (20, 10, "2"), (20, 9, "2"));
        // The first set went to failure against an RPE 8 (two in reserve) target; the second fell short.
        await LogSets(h, await h.Workouts.Start(template, null, default), (20, 10, "0"), (20, 6, "2"));

        var next = await h.Workouts.Start(template, null, default);
        var first = next.Exercises.Single().Sets[0];
        var second = next.Exercises.Single().Sets[1];
        Assert.Equal(20, second.WeightKg);
        // The dip is fatigue, so the load holds; but the first set is re-aimed to 8 reps at two in
        // reserve, and a second set after it at the same load must not ask for more (9).
        Assert.Equal(20, first.WeightKg);
        Assert.Equal(8, first.Reps);
        Assert.Equal(8, second.Reps);
        Assert.Contains("set before it", second.Suggestion!.Reason);
        var history = await h.Workouts.PreviousExposures(next.Exercises.Single().ExerciseId, "Curl", default);
        Assert.Equal(2, history[2][0].PriorOvershoot);
        Assert.Equal(0, history[2][0].PriorReserve);
        Assert.Null(history[1][0].PriorOvershoot);
    }

    [Fact]
    public async Task No_rep_target_stays_empty_and_does_not_automatically_increase_load()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var template = await Template(h, new SetPrescription(null, null, 8, null, null, null, null));
        await Log(h, await h.Workouts.Start(template, null, default), 50, 8, 8);
        var next = await h.Workouts.Start(template, null, default);
        var set = Assert.Single(next.Exercises.Single().Sets);
        Assert.Equal(50, set.WeightKg);
        Assert.Null(set.Reps);
        Assert.False(set.Done);
    }

    [Fact]
    public async Task Five_plus_RIR_reaches_the_policy_and_history_keeps_more_than_four_sessions()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var template = await Template(h, Harness.Set(10, 15));
        for (var index = 0; index < 5; index++)
            await Log(h, await h.Workouts.Start(template, null, default), 50, 15, null, "5+");
        var next = await h.Workouts.Start(template, null, default);
        var exercise = next.Exercises.Single();
        Assert.Equal(55, exercise.Sets[0].WeightKg); // "5+" is far easier than RPE 8: the capped calibration jump applies
        var history = await h.Workouts.PreviousExposures(exercise.ExerciseId, exercise.Name, default);
        Assert.Equal(5, history[1].Count);
        Assert.All(history[1], exposure => Assert.Equal("5+", exposure.Rir));
        Assert.All(history[1], exposure => Assert.True(exposure.HasPrescription));
        Assert.All(history[1], exposure => Assert.Equal(10, exposure.RepMin));
        var sessionIds = await h.Db.Workouts.Select(session => session.Id).ToListAsync();
        Assert.All(history[1], exposure => Assert.Contains(exposure.SessionId, sessionIds));
    }

    [Fact]
    public async Task An_added_later_set_with_different_rir_or_reps_adapts_from_the_closest_earlier_set()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("pushdown", "Tricep Pushdown", "Triceps", "Cable", null, 2.5));
        var id = await h.ExerciseId("pushdown");
        var twoSets = await h.Templates.Create(Harness.Template("Week 1", Harness.Exercise(id, "Tricep Pushdown",
            Harness.Set(10, 12) with { Rir = "2", TargetRpe = null },
            Harness.Set(10, 12) with { Rir = "1", TargetRpe = null })), null, 1, 0, default);
        var threeSets = await h.Templates.Create(Harness.Template("Week 2", Harness.Exercise(id, "Tricep Pushdown",
            Harness.Set(10, 12) with { Rir = "2", TargetRpe = null },
            Harness.Set(10, 12) with { Rir = "1", TargetRpe = null },
            Harness.Set(10, 12) with { Rir = "0", TargetRpe = null })), null, 1, 0, default);

        await LogSets(h, await h.Workouts.Start(twoSets.Id, null, default), (25, 11, "2"), (25, 11, "1"));

        var next = (await h.Workouts.Start(threeSets.Id, null, default)).Exercises.Single().Sets;
        Assert.All(next, set => Assert.NotNull(set.WeightKg));
        Assert.Equal(25, next[2].WeightKg);
        Assert.DoesNotContain("No comparable completed set", next[2].Suggestion!.Reason);
    }

    [Fact]
    public async Task An_underestimated_first_set_adopts_the_heavier_later_set_instead_of_capping_the_whole_exercise_down()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var pause = Harness.Set(12, 12) with { Rir = "2", TargetRpe = null, Notes = "Pause set" };
        var template = await Template(h, pause, pause, pause);
        await LogSets(h, await h.Workouts.Start(template, null, default),
            (160, 10, "3"), (190, 10, "2"), (190, 10, "2"));

        var sets = (await h.Workouts.Start(template, null, default)).Exercises.Single().Sets;
        Assert.All(sets, set =>
        {
            Assert.Equal(180, set.WeightKg);
            Assert.Equal(12, set.Reps);
            Assert.DoesNotContain("no heavier", set.Suggestion!.Reason, StringComparison.OrdinalIgnoreCase);
        });
    }

    [Fact]
    public async Task A_heavier_later_set_does_not_override_an_earlier_set_when_prescriptions_differ_or_effort_was_missed()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        // Pyramid prescription: Set 1 (12 reps) and Set 2 (8 reps) have different targets.
        var pyramid = await Template(h,
            Harness.Set(12, 12) with { Rir = "2", TargetRpe = null },
            Harness.Set(8, 8) with { Rir = "2", TargetRpe = null });
        await LogSets(h, await h.Workouts.Start(pyramid, null, default), (160, 10, "3"), (190, 8, "2"));
        var pyramidNext = (await h.Workouts.Start(pyramid, null, default)).Exercises.Single().Sets;
        Assert.Equal(155, pyramidNext[0].WeightKg);

        // Same prescription, but Set 2 overshot its effort target (0 RIR vs 2 RIR target).
        await using var h2 = await Harness.Create();
        await h2.SignIn();
        var flat = Harness.Set(12, 12) with { Rir = "2", TargetRpe = null };
        var flatTemplate = await Template(h2, flat, flat);
        await LogSets(h2, await h2.Workouts.Start(flatTemplate, null, default), (160, 10, "3"), (190, 10, "0"));
        var flatNext = (await h2.Workouts.Start(flatTemplate, null, default)).Exercises.Single().Sets;
        Assert.Equal(155, flatNext[0].WeightKg);
    }
}
