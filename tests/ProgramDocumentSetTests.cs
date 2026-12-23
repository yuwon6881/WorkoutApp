using System.Text.Json;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// How a written set becomes the prescription the app stores. An agent reports what the source prints, so spellings
/// that carry the same meaning are read rather than sent back, and nothing printed is lost on the way.
public sealed class ProgramDocumentSetTests
{
    private static async Task<List<SetPrescription>> Sets(string sets, string notes = "")
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null));
        var written = $$"""{"sourceName":"Bench press","notes":{{JsonSerializer.Serialize(notes)}},"sets":[{{sets}}]}""";
        var result = await h.Documents().Create(ProgramDocumentFixture.OneDay(written), Guid.NewGuid(), default);
        Assert.True(result.Created is not null, Json.Write(result.Refused));
        return (await h.Programs.Get(result.Created!.ProgramId, default)).Workouts.Single().Exercises.Single().Sets;
    }

    private static async Task<SetPrescription> Set(string set, string notes = "") => Assert.Single(await Sets(set, notes));

    [Theory]
    [InlineData("AMRAP", "AMRAP")]
    [InlineData("Dropset", "Dropset")]
    [InlineData("drop set", "Dropset")]
    [InlineData("Myo-reps", "Myo-reps")]
    [InlineData("lengthened_partials", "Lengthened partials")]
    [InlineData("LengthenedPartials", "Lengthened partials")]
    [InlineData("Pause", "Pause set")]
    [InlineData("tempo", "Tempo set")]
    [InlineData("Tempo set", "Tempo set")]
    public async Task A_set_type_is_read_whatever_its_capitals_or_separators(string type, string expected)
    {
        var set = await Set($$"""{"repMin":8,"repMax":10,"type":"{{type}}"}""");
        Assert.Equal(expected, set.Notes);
        Assert.False(set.Warmup);
    }

    [Theory]
    [InlineData("Warmup")]
    [InlineData("WARM-UP")]
    [InlineData("warm up")]
    public async Task A_warm_up_type_is_a_warm_up_however_it_is_spelled(string type)
    {
        var sets = await Sets($$"""{"type":"{{type}}"},{"type":"Normal","repMin":8,"repMax":10}""");
        Assert.Equal([true, false], sets.Select(set => set.Warmup));
        Assert.All(sets, set => Assert.Null(set.Notes));
    }

    [Theory]
    [InlineData("AMRAP")]
    [InlineData("Max reps")]
    [InlineData("As many reps as possible")]
    public async Task Printed_open_reps_without_a_type_make_an_amrap_set(string reps)
        => Assert.Contains("AMRAP", (await Set($$"""{"repsText":"{{reps}}"}""")).Notes);

    [Fact]
    public async Task A_set_note_that_repeats_the_exercise_note_still_marks_amrap()
        => Assert.Contains("AMRAP", (await Set("""{"repsText":"AMRAP","notes":"AMRAP"}""", "AMRAP")).Notes);

    [Theory]
    [InlineData("3 seconds negative")]
    [InlineData("3-sec negative")]
    [InlineData("Lower for a 3 second negative")]
    public async Task A_negative_outranks_amrap_when_both_are_printed(string coaching)
    {
        var set = await Set("""{"repsText":"AMRAP"}""", coaching);
        Assert.Contains("Tempo set", set.Notes);
        Assert.DoesNotContain("AMRAP", set.Notes);
    }

    [Fact]
    public async Task Another_set_type_outranks_amrap()
    {
        var set = await Set("""{"repsText":"AMRAP","type":"dropset"}""");
        Assert.Contains("Dropset", set.Notes);
        Assert.DoesNotContain("AMRAP", set.Notes);
    }

    [Fact]
    public async Task A_type_is_never_read_into_a_warm_up_or_a_plain_set()
    {
        var sets = await Sets("""{"type":"warmup","repsText":"AMRAP"},{"repMin":8,"repMax":10}""", "Controlled reps");
        Assert.All(sets, set => Assert.Null(set.Notes));
    }

    [Theory]
    [InlineData("dropset", "Two Drop Sets (~25% per)", "Two Drop Sets (~25% per)")]
    [InlineData("myoreps", "Myo-reps", "Myo-reps")]
    [InlineData("lengthenedPartials", "Lengthened Partials (Extend Set)", "Lengthened Partials (Extend Set)")]
    [InlineData("partials", "Long-length Partials (on all reps of the last set)", "Long-length Partials (on all reps of the last set)")]
    [InlineData("dropset", "Reduce the weight 25%", "Reduce the weight 25% — Dropset")]
    public async Task A_set_type_is_named_in_the_set_note_only_when_the_note_does_not_already_say_it(string type, string note, string expected)
        => Assert.Equal(expected, (await Set($$"""{"repMin":8,"repMax":10,"type":"{{type}}","notes":"{{note}}"}""")).Notes);

    [Theory]
    [InlineData("5", "5")]
    [InlineData("5.5", "5")]
    [InlineData("4.5", "5+")]
    [InlineData("4", "5+")]
    [InlineData("1", "5+")]
    public async Task An_effort_below_the_supported_rpe_range_becomes_reps_in_reserve_and_keeps_the_printed_value(string rpe, string expectedRir)
    {
        // The app stores easy effort as reps in reserve (the logger shows it as "5+"), not as an RPE below 6.
        var set = await Set($$"""{"repMin":8,"repMax":10,"targetRpe":{{rpe}}}""");
        Assert.Null(set.TargetRpe);
        Assert.Equal(expectedRir, set.Rir);
        Assert.Contains($"Program RPE: {rpe}.", set.Notes);
    }

    [Theory]
    [InlineData("8.25", 8.5)]
    [InlineData("8.2", 8)]
    [InlineData("9.75", 10)]
    [InlineData("7.3", 7.5)]
    public async Task An_rpe_between_the_half_points_is_rounded_to_the_nearest_half_and_keeps_the_printed_value(string rpe, double expected)
    {
        var set = await Set($$"""{"repMin":8,"repMax":10,"targetRpe":{{rpe}}}""");
        Assert.Equal(expected, set.TargetRpe);
        Assert.Contains($"Program RPE: {rpe}.", set.Notes);
    }

    [Theory]
    [InlineData("\"targetRpe\":5.5", true)]
    [InlineData("\"rir\":\"4-5\"", false)]
    [InlineData("\"targetRpe\":6", false)]
    public async Task An_effort_the_app_has_to_rewrite_is_reported(string effort, bool reported)
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("squat", "Squat", "Quads", "Barbell", null));
        var check = await h.Documents().Check(ProgramDocumentFixture.OneDay($$"""{"sourceName":"Squat","sets":[{"repMin":8,"repMax":10,"restSeconds":90,{{effort}} }]}"""), default);
        Assert.True(check.Ready, Json.Write(check));
        Assert.Equal(reported, check.Notes.Any(note => note.Contains("RPE 6", StringComparison.Ordinal)));
    }

    [Fact]
    public async Task A_supported_effort_and_a_stated_reserve_are_left_alone()
    {
        var sets = await Sets("""
            {"repMin":8,"repMax":10,"targetRpe":6},{"repMin":8,"repMax":10,"targetRpe":9.5},{"repMin":8,"repMax":10,"targetRpe":4,"rir":"7"},
            {"repMin":8,"repMax":10,"rir":"1-2"},{"repMin":8,"repMax":10,"rir":"3+"}
            """);
        Assert.Equal([6, 9.5, null, null, null], sets.Select(set => set.TargetRpe));
        Assert.Equal([null, null, "7", "1-2", "3+"], sets.Select(set => set.Rir));
        Assert.All(sets.Take(2), set => Assert.Null(set.Notes));
    }

    [Theory]
    [InlineData("30SEC", 30)]
    [InlineData("30 sec", 30)]
    [InlineData("1-2 MIN", 90)]
    [InlineData("3-5 MIN", 240)]
    [InlineData("2 min", 120)]
    [InlineData("as long as you need", null)]
    public async Task A_printed_rest_without_seconds_gets_its_seconds_when_it_can_be_read(string printed, int? expected)
    {
        var set = await Set($$"""{"repMin":8,"repMax":10,"restText":"{{printed}}"}""");
        Assert.Equal(expected, set.RestSeconds);
        Assert.Equal(printed, set.RestText);
    }

    [Fact]
    public async Task Stated_seconds_win_over_the_printed_rest_text()
        => Assert.Equal(100, (await Set("""{"repMin":8,"repMax":10,"restSeconds":100,"restText":"1-2 MIN"}""")).RestSeconds);

    [Fact]
    public async Task A_set_note_that_repeats_the_exercise_note_is_dropped_and_a_set_specific_one_is_kept()
    {
        var sets = await Sets("""
            {"repMin":8,"repMax":10,"loadText":"75% 1RM","notes":"Keep your hips down."},{"repMin":8,"repMax":10,"notes":"  keep your hips DOWN. "},
            {"repMin":6,"repMax":8,"notes":"Last set: add a pause."}
            """, "Keep your hips down.");
        Assert.Equal([null, null, "Last set: add a pause."], sets.Select(set => set.Notes));
        Assert.Equal("75% 1RM", sets[0].LoadText);
    }

    [Fact]
    public async Task A_pause_on_every_rep_marks_the_working_sets_that_have_no_other_technique()
    {
        var sets = await Sets("""{"type":"warmup"},{"repMin":8,"repMax":10},{"repMin":8,"repMax":10,"type":"lengthenedPartials"}""",
            "Slight 1 second pause at the bottom of each rep.");
        Assert.Equal([null, SetTechniques.Pause, SetTechniques.LengthenedPartials], sets.Select(set => SetTechniques.Of(set.Notes)));
    }

    [Theory]
    [InlineData("Do not pause between reps.", null)]
    [InlineData("Pause 1.5 s on the last set.", SetTechniques.Pause)]
    public async Task A_pause_marks_only_the_sets_the_note_names(string notes, string? last)
    {
        var sets = await Sets("""{"repMin":8,"repMax":10},{"repMin":8,"repMax":10}""", notes);
        Assert.Equal([null, last], sets.Select(set => SetTechniques.Of(set.Notes)));
    }

    [Fact]
    public async Task A_21s_set_printed_as_segments_targets_their_total_and_keeps_the_printed_text()
    {
        var sets = await Sets("""{"repsText":"7/7/7","count":2}""", "First 7 reps bottom half of ROM, next 7 reps top half of ROM, last 7 reps full ROM.");
        Assert.Equal(2, sets.Count);
        Assert.All(sets, set => Assert.Equal((21, 21, "7/7/7"), (set.RepMin, set.RepMax, set.RepsText)));
    }
}
