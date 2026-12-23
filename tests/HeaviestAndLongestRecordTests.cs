using System.Text.Json;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;
using static Workout.Tests.Logged;

namespace Workout.Tests;

/// The two records a lifter reads straight off the log: the heaviest weight an exercise was ever done
/// at, and the longest a timed one was ever held. Mirrored for the open workout by livePrLoads.test.ts.
public sealed class HeaviestAndLongestRecordTests
{
    // ---- Heaviest weight ----

    [Theory]
    [InlineData(105, 1, "heaviest")] // a single, far below the strength of 100 kg x 8
    [InlineData(105, 8, "e1rm heaviest")]
    [InlineData(100, 9, "both")] // the same weight again
    [InlineData(95, 3, "")]
    public async Task More_weight_than_ever_is_a_record_whatever_the_reps(double kg, int reps, string marks)
    {
        await using var log = await RecordLog.Create("Bench press");
        await log.Workout(new Logged(100, 8));
        Assert.Equal(marks, await log.NewestMark(new Logged(kg, reps)));
    }

    [Fact]
    public async Task Working_up_leaves_the_record_with_the_heaviest_set_alone()
    {
        await using var log = await RecordLog.Create("Bench press");
        await log.Workout(new Logged(100, 12));
        await log.Workout(new Logged(102.5, 3), new Logged(105, 3), new Logged(105, 2), new Logged(100, 5));
        Assert.Equal(["", "heaviest", "", ""], await log.NewestMarks());
    }

    [Fact]
    public async Task A_first_workout_sets_the_weight_to_beat()
    {
        await using var log = await RecordLog.Create("Bench press");
        await log.Workout(new Logged(60, 8), new Logged(80, 5));
        Assert.Equal(["", ""], await log.NewestMarks());
    }

    [Fact]
    public async Task The_same_plates_stored_to_the_gram_or_exactly_are_not_heavier()
    {
        await using var log = await RecordLog.Create("Bench press");
        await log.Workout(new Logged(102.058, 8));
        Assert.Equal("", await log.NewestMark(new Logged(225 / 2.2046226218, 5)));
    }

    [Fact]
    public async Task A_warm_up_neither_holds_nor_blocks_the_heaviest_weight()
    {
        await using var log = await RecordLog.Create("Bench press");
        await log.Workout(new Logged(100, 12), new Logged(120, 1, Warmup: true));
        await log.Workout(new Logged(130, 1, Warmup: true), new Logged(105, 2));
        Assert.Equal(["", "heaviest"], await log.NewestMarks());
    }

    [Theory]
    [InlineData(12.5, "heaviest")]
    [InlineData(10d, "")]
    [InlineData(null, "")] // added weight left blank is unknown
    public async Task Added_weight_counts_as_entered(double? added, string marks)
    {
        await using var log = await RecordLog.Create("Weighted Pull-Up", LoadModels.FullBodyweight, ResistanceModes.Added);
        // Heavier then, so the estimate stays below the earlier one.
        await log.Workout(new Logged(10, 8, 100));
        Assert.Equal(marks, await log.NewestMark(new Logged(added, 5, added is { } kg ? 80 + kg : null)));
    }

    [Theory]
    [InlineData("Assisted Pull-Up", LoadModels.FullBodyweight, ResistanceModes.Assistance)]
    [InlineData("My assisted dip machine", LoadModels.External, ResistanceModes.External)]
    public async Task With_help_from_a_machine_the_least_help_is_the_record(string name, string model, string mode)
    {
        await using var log = await RecordLog.Create(name, model, mode);
        await log.Workout(new Logged(20, 8));
        Assert.Equal("", await log.NewestMark(new Logged(25, 5)));
        Assert.Equal("heaviest", await log.NewestMark(new Logged(15, 5)));
    }

    [Fact]
    public async Task Bodyweight_alone_is_never_the_heaviest_weight()
    {
        await using var log = await RecordLog.Create("Pull-Up", LoadModels.FullBodyweight, ResistanceModes.Bodyweight);
        await log.Workout(new Logged(null, 12, 80));
        Assert.Equal("", await log.NewestMark(new Logged(null, 5, 84)));
    }

    [Fact]
    public async Task A_weight_measured_another_way_is_not_compared()
    {
        await using var log = await RecordLog.Create("Pull-Up", LoadModels.FullBodyweight, ResistanceModes.Added);
        await log.Workout(new Logged(10, 8, 90));
        log.Measure(LoadModels.External, ResistanceModes.External);
        Assert.Equal("", await log.NewestMark(new Logged(50, 8)));
    }

    [Fact]
    public async Task Only_the_row_with_the_heaviest_set_holds_the_record()
    {
        await using var log = await RecordLog.Create("Bench press");
        await log.Workout(new Logged(100, 12));
        const string external = LoadModels.External;
        await log.WorkoutOf((external, ResistanceModes.External, new Logged(102.5, 2)), (external, ResistanceModes.External, new Logged(105, 2)));
        Assert.Equal([false, true], await log.NewestRows());
        Assert.Equal(1, await log.NewestCount());
    }

    // ---- Longest hold ----

    [Theory]
    [InlineData("Plank", LoadModels.RepsOnly, ResistanceModes.RepsOnly)]
    [InlineData("Dead Hang", LoadModels.FullBodyweight, ResistanceModes.Bodyweight)]
    public async Task Holding_longer_than_ever_is_a_record(string name, string model, string mode)
    {
        await using var log = await RecordLog.Create(name, model, mode);
        await log.Workout(Hold(null, 60));
        Assert.Equal("", await log.NewestMark(Hold(null, 60)));
        Assert.Equal("longest", await log.NewestMark(Hold(null, 61)));
        Assert.Equal("", await log.NewestMark(Hold(null, 45)));
        Assert.Equal(0, await log.NewestCount());
    }

    [Fact]
    public async Task One_workout_has_one_longest_hold()
    {
        await using var log = await RecordLog.Create("Plank", LoadModels.RepsOnly, ResistanceModes.RepsOnly);
        await log.Workout(Hold(null, 60));
        await log.Workout(Hold(null, 70), Hold(null, 80), Hold(null, 80), Hold(null, 65));
        Assert.Equal(["", "longest", "", ""], await log.NewestMarks());
        Assert.Equal(1, await log.NewestCount());
    }

    [Theory]
    [InlineData(30d, 61, "")] // 40 kg was already held for 90 seconds
    [InlineData(30d, 91, "longest")]
    [InlineData(40d, 91, "longest")]
    [InlineData(35d, 60, "")] // never held before, and lighter than 40 kg
    [InlineData(45d, 20, "heaviest")]
    [InlineData(null, 300, "")] // weight left blank is unknown
    public async Task A_hold_with_weight_must_beat_heavier_holds_too(double? kg, int seconds, string marks)
    {
        await using var log = await RecordLog.Create("Farmer's Walk");
        await log.Workout(Hold(30, 60), Hold(40, 90));
        Assert.Equal(marks, await log.NewestMark(Hold(kg, seconds)));
    }

    [Fact]
    public async Task Seconds_are_never_compared_with_reps()
    {
        await using var log = await RecordLog.Create("Barbell Hold");
        await log.Workout(new Logged(60, 12));
        Assert.Equal("", await log.NewestMark(Hold(80, 45))); // the first hold sets the bar
        Assert.Equal("reps", await log.NewestMark(new Logged(60, 13)));
        Assert.Equal("longest", await log.NewestMark(Hold(80, 46)));
        Assert.Equal("e1rm heaviest", await log.NewestMark(new Logged(70, 12)));
    }

    // ---- What the app is told ----

    [Fact]
    public async Task A_finished_hold_carries_its_trophy_and_the_next_workout_carries_the_time_to_beat()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("plank", "Plank", "Abs", "Bodyweight", null, LoadModel: LoadModels.RepsOnly, TrackingMode: TrackingModes.Duration));
        var plank = await h.ExerciseId("plank");
        var template = await h.Templates.Create(Harness.Template("Core", Harness.Exercise(plank, "Plank", Harness.Set(30, 60, null))), null, 1, 0, default);

        async Task<SessionView> Log(int seconds)
        {
            var session = await h.Workouts.Start(template.Id, null, default);
            using var patch = JsonDocument.Parse($$"""
                {"revision":{{session.Revision}},"mutationId":"{{Guid.NewGuid()}}","durationSeconds":{{seconds}},"done":true}
                """);
            var saved = await h.Workouts.PatchSet(session.Id, session.Exercises.Single().Sets[0].Id, patch.RootElement.Clone(), default);
            return await h.Workouts.Finish(session.Id, saved.Revision, default);
        }

        Assert.Equal(0, (await Log(60)).PrCount);
        var longer = await Log(75);
        Assert.Equal(1, longer.PrCount);
        var exercise = Assert.Single(longer.Exercises);
        Assert.True(exercise.IsPr);
        Assert.Null(exercise.PrKind);
        var set = Assert.Single(exercise.Sets);
        Assert.True(set.IsPr);
        Assert.True(set.PrLongest);
        Assert.False(set.PrHeaviest);

        var next = await h.Workouts.Start(template.Id, null, default);
        var toBeat = Assert.Single(Assert.Single(next.Exercises).PreviousHoldRecords!);
        Assert.Equal(75, toBeat.Seconds);
        Assert.Null(toBeat.LoadKg);
        Assert.Null(Assert.Single(next.Exercises).PreviousRepRecords);
    }
}
