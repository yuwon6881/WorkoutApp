using Workout.Api.Domain;
using Xunit;

namespace Workout.Tests;

/// What a lifter would call a personal record, stated workout by workout: each case logs one or
/// more earlier workouts and asks what the newest one earned.
public sealed class PersonalRecordRulesTests
{
    private const double PoundsPerKg = 2.2046226218;

    // ---- Bodyweight, added and assisted lifts ----

    [Theory]
    [InlineData(79.6, 15, "reps")] // three more pull-ups at a scale weight 0.8 kg down
    [InlineData(80.4, 12, null)] // the same reps again
    [InlineData(null, 13, "reps")] // no scale weight known today
    public async Task More_bodyweight_reps_is_a_record_whatever_the_scale_says(double? bodyweight, int reps, string? kind)
    {
        await using var log = await RecordLog.Create("Pull-Up", LoadModels.FullBodyweight, ResistanceModes.Bodyweight);
        await log.Workout(new Logged(null, 12, 80.4));
        Assert.Equal(kind, await log.Newest(new Logged(null, reps, bodyweight)));
    }

    [Theory]
    [InlineData(10d, 9, "reps")]
    [InlineData(10d, 8, null)]
    [InlineData(null, 20, null)] // added weight left blank is unknown, not bodyweight
    public async Task Added_weight_compares_reps_at_the_same_added_weight(double? added, int reps, string? kind)
    {
        await using var log = await RecordLog.Create("Weighted Pull-Up", LoadModels.FullBodyweight, ResistanceModes.Added);
        // Heavier then: the estimate stays below the earlier one, so only the reps can be a record.
        await log.Workout(new Logged(10, 8, 100));
        Assert.Equal(kind, await log.Newest(new Logged(added, reps, added is { } kg ? 85 + kg : null)));
    }

    [Theory]
    [InlineData(20, 11, "reps")]
    [InlineData(30, 9, null)] // ten reps with less help already beats nine with more
    [InlineData(30, 11, "reps")]
    public async Task Less_assistance_is_the_harder_set(double assistance, int reps, string? kind)
    {
        await using var log = await RecordLog.Create("Assisted Pull-Up", LoadModels.FullBodyweight, ResistanceModes.Assistance);
        await log.Workout(new Logged(20, 10, 80), new Logged(30, 8, 70));
        Assert.Equal(kind, await log.Newest(new Logged(assistance, reps, 60 - assistance)));
    }

    [Theory]
    [InlineData(25, 8, null)] // more help from the machine is not more strength
    [InlineData(20, 9, "reps")]
    public async Task Help_entered_as_a_plain_weight_never_reads_as_strength(double assistance, int reps, string? kind)
    {
        await using var log = await RecordLog.Create("My assisted dip machine", LoadModels.External, ResistanceModes.External);
        await log.Workout(new Logged(20, 8));
        Assert.Equal(kind, await log.Newest(new Logged(assistance, reps)));
    }

    // ---- Reps against heavier work ----

    [Theory]
    [InlineData(10, null)] // more than the 8 done at 50 kg, but 60 kg was already lifted for 12
    [InlineData(12, null)]
    [InlineData(13, "reps")]
    public async Task Reps_at_a_lighter_weight_must_beat_heavier_sets_too(int reps, string? kind)
    {
        await using var log = await RecordLog.Create("Bench press");
        await log.Workout(new Logged(60, 12), new Logged(50, 8));
        Assert.Equal(kind, await log.Newest(new Logged(50, reps)));
    }

    [Fact]
    public async Task A_back_off_set_does_not_beat_todays_own_heavier_set()
    {
        await using var log = await RecordLog.Create("Bench press");
        await log.Workout(new Logged(60, 8), new Logged(50, 8));
        await log.Workout(new Logged(60, 11), new Logged(50, 10), new Logged(50, 12));
        Assert.Equal(["both", null, "reps"], await log.NewestSets());
    }

    // ---- Ties ----

    [Theory]
    [InlineData(8, null)]
    [InlineData(9, "both")]
    public async Task The_same_plates_stored_to_the_gram_or_exactly_are_a_tie(int reps, string? kind)
    {
        await using var log = await RecordLog.Create("Bench press");
        await log.Workout(new Logged(102.058, 8)); // 225 lb rounded to a gram by an earlier version
        Assert.Equal(kind, await log.Newest(new Logged(225 / PoundsPerKg, reps)));
    }

    [Fact]
    public async Task The_first_of_two_sets_with_the_same_plates_holds_the_record()
    {
        await using var log = await RecordLog.Create("Bench press");
        await log.Workout(new Logged(90, 8));
        await log.Workout(new Logged(102.058, 8), new Logged(225 / PoundsPerKg, 8));
        Assert.Equal(["e1rm", null], await log.NewestSets());
    }

    // ---- One exercise, one history ----

    [Theory]
    [InlineData(85, null)]
    [InlineData(105, "e1rm")]
    public async Task A_renamed_exercise_keeps_the_records_it_had(double kg, string? kind)
    {
        await using var log = await RecordLog.Create("Bench Press");
        await log.Workout(new Logged(100, 8));
        log.Rename("Barbell Bench Press");
        await log.Workout(new Logged(80, 8));
        Assert.Equal(kind, await log.Newest(new Logged(kg, 8)));
    }

    [Fact]
    public async Task One_exercise_counts_once_however_its_rows_are_measured()
    {
        await using var log = await RecordLog.Create("Pull-Up", LoadModels.FullBodyweight, ResistanceModes.Bodyweight);
        await log.Workout(new Logged(null, 14, 80));
        log.Measure(LoadModels.External, ResistanceModes.External);
        await log.Workout(new Logged(20, 5));
        // The rep record comes from one row and the strength record from the other.
        await log.WorkoutOf((LoadModels.FullBodyweight, ResistanceModes.Bodyweight, new Logged(null, 15, 80)),
            (LoadModels.External, ResistanceModes.External, new Logged(30, 5)));
        Assert.Equal(["reps", "e1rm"], await log.NewestSets());
        Assert.Equal(1, await log.NewestCount());
    }
}
