using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class SourceContradictionTests
{
    [Theory]
    [InlineData("Push these all very hard. Go to true failure.", 9, true)]
    [InlineData("Push these all very hard. Go to true failure.", 10, false)]
    [InlineData("Take every set to failure.", 7, true)]
    [InlineData("All sets are taken to technical failure.", 8, true)]
    [InlineData("Push all working sets to muscular failure", 9, true)]
    [InlineData("Take every set close to failure.", 7, false)]
    [InlineData("Take every set to within 2 reps of failure.", 8, false)]
    [InlineData("All sets: do not go to failure.", 9, false)]
    [InlineData("On the last set only: go to failure.", 9, false)]
    public void Unqualified_all_set_failure_conflicts_with_reserved_targets(string note, int rpe, bool expected)
    {
        var draft = Draft(note, Set("10-12", 10, 12) with { TargetRpe = rpe, Rir = (10 - rpe).ToString() });
        Assert.Equal(expected, SourceContradictions.Find(draft.Workouts).Any(found => found.Code == "effort_instruction_conflict"));
        Assert.Equal(rpe, draft.Workouts[0].Exercises[0].Sets[0].TargetRpe);
        Assert.Equal(note, draft.Workouts[0].Exercises[0].Notes);
    }

    [Fact]
    public void Contradictory_failure_instructions_are_found()
    {
        var draft = Draft("AVOID FAILURE. TAKE THE FINAL SET OF EACH EXERCISE TO FAILURE", Set("12", 12, 12));
        var found = Assert.Single(SourceContradictions.Find(draft.Workouts), found => found.Code == "effort_instruction_conflict");
        Assert.Null(found.SetIndex);
    }
    private const string TwentyOneRepInstructions =
        "FIRST 7 REPS BOTTOM HALF OF ROM, NEXT 7 REPS TOP HALF OF ROM, LAST 7 REPS FULL ROM";

    [Fact]
    public void Conflicting_single_rep_target_is_flagged_at_the_rep_field_without_rewriting_source_values()
    {
        var draft = Draft(TwentyOneRepInstructions,
            Set("10", 10, 10, warmup: true),
            Set("10", 10, 10),
            Set("10", 10, 10));

        var found = Assert.Single(SourceContradictions.Find(draft.Workouts), found => found.Code == "rep_technique_conflict");

        Assert.Equal(1, found.SetIndex);
        Assert.Equal(draft.Workouts[0].Exercises[0].LineId, found.Exercise.LineId);
        Assert.Contains("10", found.Message);
        Assert.Contains("7+7+7 = 21 reps", found.Message);
        Assert.Equal(["10", "10", "10"], draft.Workouts[0].Exercises[0].Sets.Select(set => set.RepsText));
    }

    [Fact]
    public void Matching_compound_reps_and_partial_instructions_are_not_a_contradiction()
    {
        var draft = Draft(TwentyOneRepInstructions, Set("7/7/7", 7, 7));

        Assert.DoesNotContain(SourceContradictions.Find(draft.Workouts), found => found.Code == "rep_technique_conflict");
    }

    [Fact]
    public void Rep_range_that_contains_the_instructed_total_is_not_flagged()
    {
        var draft = Draft(TwentyOneRepInstructions, Set("20-22", 20, 22));

        Assert.DoesNotContain(SourceContradictions.Find(draft.Workouts), found => found.Code == "rep_technique_conflict");
    }

    [Theory]
    [InlineData("7 REPS BOTTOM 1/2 ROM, 7 REPS TOP 1/2 ROM, 7 REPS FULL ROM")]
    [InlineData("7 REPS BOTTOM ½ ROM, 7 REPS TOP ½ ROM, 7 REPS FULL ROM")]
    [InlineData("7 reps in the bottom half, 7 reps in the top half, then 7 full reps.")]
    [InlineData("7 bottom-half reps, 7 top-half reps and 7 full-range reps")]
    public void Fractional_rom_segments_are_checked_against_the_printed_rep_target(string notes)
    {
        var draft = Draft(notes, Set("15", 15, 15));

        var found = Assert.Single(SourceContradictions.Find(draft.Workouts), found => found.Code == "rep_technique_conflict");

        Assert.Contains("7+7+7 = 21 reps", found.Message);
        Assert.Equal("15", draft.Workouts[0].Exercises[0].Sets[0].RepsText);
    }

    [Theory]
    [InlineData(2, true)]
    [InlineData(3, false)]
    public void Numbered_working_set_instructions_beyond_the_actual_count_are_found(int count, bool conflict)
    {
        var sets = Enumerable.Repeat(Set("4, 6, 8", 4, 4), count).Prepend(Set("8", 8, 8, warmup: true)).ToArray();
        var draft = Draft("For set 2, drop the weight and do 6 reps. For set 3, drop it again and do 8 reps.", sets);

        var contradictions = SourceContradictions.Find(draft.Workouts).Where(found => found.Code == "working_set_instruction_conflict").ToList();

        Assert.Equal(conflict ? 1 : 0, contradictions.Count);
        Assert.Equal(count + 1, draft.Workouts[0].Exercises[0].Sets.Count);
    }

    [Theory]
    [InlineData("Use partial reps after you reach the printed target, then extend the set to failure.")]
    [InlineData("This discussion references partial reps and full-ROM training as general options.")]
    [InlineData("One and a half reps: 1 full rep, then 1 rep in the bottom half, counts as one.")]
    [InlineData("Do 10 full reps. Keep the bottom half slow.")]
    public void Explanatory_or_extension_only_text_does_not_invent_a_rep_total(string notes)
    {
        var draft = Draft(notes, Set("10", 10, 10));

        Assert.DoesNotContain(SourceContradictions.Find(draft.Workouts), found => found.Code == "rep_technique_conflict");
    }

    private static ProgramDraft Draft(string notes, params DraftSet[] sets)
    {
        var exercise = new DraftExercise(Guid.NewGuid(), "EZ Bar Curl 21s", null, notes, [.. sets]);
        var workout = new DraftWorkout(Guid.NewGuid(), 6, "Day 5", null, null, [exercise]);
        return new ProgramDraft("High Frequency Full Body", [workout]);
    }

    private static DraftSet Set(string repsText, int min, int max, bool warmup = false)
        => new(min, max, 8, 90, null, null, null,
            RepsText: repsText, RestText: "90 sec", Warmup: warmup);
}
