using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public class WorkoutRepPrBuilderTests
{
    [Theory]
    [InlineData(12, false)]
    [InlineData(13, true)]
    public void Repeated_blocks_follow_exercise_order(int lastReps, bool lastPr)
    {
        var prior = Guid.NewGuid();
        var current = Guid.NewGuid();
        var first = Exposure(current, FirstFinish.AddDays(1), 0, 50, 12) with { ExercisePosition = 0 };
        var second = Exposure(current, FirstFinish.AddDays(1), 1, 50, lastReps) with
        { SessionExerciseId = Guid.NewGuid(), Position = 0, ExercisePosition = 1 };
        var result = WorkoutRepPrBuilder.Build([second, Exposure(prior, FirstFinish, 0, 50, 10), first]);
        Assert.True(result.Exercises[first.SessionExerciseId].IsPr);
        Assert.Equal(lastPr, result.Exercises[second.SessionExerciseId].IsPr);
        Assert.Equal(lastPr, result.Sets[second.SetId].IsPr);
    }

    // 225 lb typed on the web before pounds stopped being rounded to a gram, then the same 225 lb
    // unrounded (prefilled, from the watch, or typed since).
    private const double RoundedKg = 102.058;
    private const double ExactKg = 225 / 2.2046226218;

    [Theory]
    [InlineData(10, false)]
    [InlineData(11, true)]
    public void One_weight_stored_rounded_and_unrounded_shares_a_rep_record(int reps, bool record)
    {
        var prior = Guid.NewGuid();
        var current = Guid.NewGuid();
        var later = Exposure(current, FirstFinish.AddDays(1), 0, ExactKg, reps);

        var result = WorkoutRepPrBuilder.Build([Exposure(prior, FirstFinish, 0, RoundedKg, 10), later]);

        Assert.Equal(record, result.Sets[later.SetId].IsPr);
        Assert.Single(result.PreviousByExercise.Values.Single());
    }

    [Fact]
    public void A_baseline_that_holds_one_weight_twice_keeps_the_higher_reps()
    {
        var current = Guid.NewGuid();
        var set = Exposure(current, FirstFinish, 0, ExactKg, 11);
        var baseline = new WorkoutRepBaseline(ExerciseId, WorkoutViewBuilder.PrKey(ExerciseId, "Bench press").Item2,
        [
            new(LoadModels.External, ResistanceModes.External, RoundedKg, 12),
            new(LoadModels.External, ResistanceModes.External, Math.Round(ExactKg, 4), 8)
        ]);

        var result = WorkoutRepPrBuilder.Build([set], [baseline]);

        Assert.False(result.Sets[set.SetId].IsPr);
        Assert.Equal(12, result.PreviousByExercise.Values.Single().Single().Reps);
    }

    private static readonly DateTime FirstFinish = new(2026, 9, 1, 10, 0, 0, DateTimeKind.Utc);
    private static readonly Guid ExerciseId = Guid.Parse("10000000-0000-0000-0000-000000000001");

    [Fact]
    public void High_rep_records_compare_the_same_exercise_load_and_resistance_mode()
    {
        var firstSession = Guid.NewGuid();
        var secondSession = Guid.NewGuid();
        var exposures = new[]
        {
            Exposure(firstSession, FirstFinish, 0, 50, 12),
            Exposure(secondSession, FirstFinish.AddDays(1), 0, 50, 15),
            Exposure(secondSession, FirstFinish.AddDays(1), 1, 50, 16),
            Exposure(secondSession, FirstFinish.AddDays(1), 2, 50, 16)
        };

        var result = WorkoutRepPrBuilder.Build(exposures);

        Assert.False(result.Exercises[Exercise(firstSession)].IsPr);
        Assert.True(result.Exercises[Exercise(secondSession)].IsPr);
        Assert.Equal("reps", result.Exercises[Exercise(secondSession)].Kind);
        Assert.Equal(16, result.Exercises[Exercise(secondSession)].Reps);
        Assert.True(result.Sets[Set(secondSession, 0)].IsPr);
        Assert.True(result.Sets[Set(secondSession, 1)].IsPr);
        Assert.False(result.Sets[Set(secondSession, 2)].IsPr);
    }

    [Fact]
    public void Bodyweight_records_are_held_at_the_weight_entered_and_keep_resistance_modes_separate()
    {
        var bodyweight = WorkoutRepPrBuilder.Load(LoadModels.FullBodyweight, ResistanceModes.Bodyweight, null);
        var added = WorkoutRepPrBuilder.Load(LoadModels.FullBodyweight, ResistanceModes.Added, 10.00004);
        var assisted = WorkoutRepPrBuilder.Load(LoadModels.FullBodyweight, ResistanceModes.Assistance, 10);

        Assert.Null(bodyweight!.LoadKg);
        Assert.Equal(10, added!.LoadKg);
        Assert.NotEqual(bodyweight, added);
        Assert.NotEqual(added, assisted);
        // A weight left blank is unknown, never bodyweight.
        Assert.Null(WorkoutRepPrBuilder.Load(LoadModels.FullBodyweight, ResistanceModes.Added, null));
        Assert.Null(WorkoutRepPrBuilder.Load(LoadModels.External, ResistanceModes.External, null));
    }

    [Fact]
    public void Full_bodyweight_rep_prs_compare_only_with_the_same_resistance_convention()
    {
        var bodyweightSession = Guid.NewGuid();
        var addedSession = Guid.NewGuid();
        var improvedAddedSession = Guid.NewGuid();
        var exposures = new[]
        {
            Exposure(bodyweightSession, FirstFinish, 0, null, 10, ResistanceModes.Bodyweight, LoadModels.FullBodyweight),
            Exposure(addedSession, FirstFinish.AddDays(1), 0, 10, 15, ResistanceModes.Added, LoadModels.FullBodyweight),
            Exposure(improvedAddedSession, FirstFinish.AddDays(2), 0, 10, 16, ResistanceModes.Added, LoadModels.FullBodyweight)
        };

        var result = WorkoutRepPrBuilder.Build(exposures);

        Assert.False(result.Exercises[Exercise(addedSession)].IsPr);
        Assert.True(result.Exercises[Exercise(improvedAddedSession)].IsPr);
    }

    [Fact]
    public void Reps_only_records_are_independent_of_weight_and_other_load_models()
    {
        var repsOnly = WorkoutRepPrBuilder.Load(LoadModels.RepsOnly, ResistanceModes.RepsOnly, null);
        var bodyweightContext = WorkoutRepPrBuilder.Load(LoadModels.BodyweightContextOnly, ResistanceModes.RepsOnly, null);
        Assert.Null(repsOnly!.LoadKg);
        Assert.Null(bodyweightContext!.LoadKg);
        Assert.NotEqual(repsOnly, bodyweightContext);
    }

    private static WorkoutRepExposure Exposure(
        Guid sessionId, DateTime finishedAt, int position, double? weightKg, int reps,
        string resistanceMode = ResistanceModes.External, string loadModel = LoadModels.External)
    {
        var sessionExerciseId = Exercise(sessionId);
        return new WorkoutRepExposure(sessionId, finishedAt, finishedAt.AddMinutes(-30),
            WorkoutViewBuilder.PrKey(ExerciseId, "Bench press"), sessionExerciseId,
            Set(sessionId, position), position, loadModel, resistanceMode, weightKg, reps);
    }

    private static Guid Exercise(Guid sessionId) => Derived(sessionId, 254);
    private static Guid Set(Guid sessionId, int position) => Derived(sessionId, position + 1);

    private static Guid Derived(Guid source, int suffix)
    {
        var bytes = source.ToByteArray();
        bytes[15] = (byte)suffix;
        return new Guid(bytes);
    }
}
