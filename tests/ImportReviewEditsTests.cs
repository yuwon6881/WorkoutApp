using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// A review item the read could not settle stops blocking once the reviewer edits what it points
/// at, and comes back when that edit is undone or the draft is restored.
public sealed class ImportReviewEditsTests
{
    [Fact]
    public void Editing_away_the_effort_conflict_clears_the_review_and_restoring_the_source_brings_it_back()
    {
        var original = Exercise("Push these all very hard. Go to true failure.",
            Set(10) with { TargetRpe = 9, Rir = "1", Notes = "To failure / AMRAP" });
        var baseline = Draft(original);
        Assert.Contains(Issues(baseline, baseline), issue => issue.Code == "effort_instruction_conflict");
        var edited = WithExercise(baseline, exercise => exercise with {
            Notes = "Use the listed effort targets for these sets. Source note: " + exercise.Notes,
            Sets = [.. exercise.Sets.Select(set => set with { Notes = null })]
        });
        Assert.DoesNotContain(Issues(baseline, edited), issue => issue.Code == "effort_instruction_conflict");
        Assert.Contains(Issues(baseline, baseline), issue => issue.Code == "effort_instruction_conflict");
    }
    private const string TwentyOneRepInstructions =
        "FIRST 7 REPS BOTTOM HALF OF ROM, NEXT 7 REPS TOP HALF OF ROM, LAST 7 REPS FULL ROM";

    [Fact]
    public void Editing_a_conflicting_exercise_clears_its_item_and_undoing_the_edit_restores_it()
    {
        var baseline = Draft(Exercise(TwentyOneRepInstructions, Set(10), Set(10)));
        Assert.Contains(Issues(baseline, baseline), issue => issue.Code == "rep_technique_conflict");

        // Any change to that exercise is the reviewer's call, even one that leaves the reps alone.
        var edited = WithExercise(baseline, exercise => exercise with
        {
            Sets = [.. exercise.Sets.Select(set => set with { TargetRpe = 9, RpeSource = "userEdited" })]
        });
        Assert.DoesNotContain(Issues(baseline, edited), issue => issue.Code == "rep_technique_conflict");

        var undone = WithExercise(edited, _ => baseline.Workouts[0].Exercises[0]);
        Assert.Contains(Issues(baseline, undone), issue => issue.Code == "rep_technique_conflict");
    }

    [Fact]
    public void An_unread_rest_moves_on_to_the_next_unedited_exercise()
    {
        var first = Exercise("", Unrested(), Unrested());
        var second = Exercise("", Unrested());
        var baseline = Draft(first, second);

        var before = Assert.Single(Issues(baseline, baseline), issue => issue.Code == "rest_unread");
        Assert.Equal(first.LineId, before.ExerciseLineId);

        // The review edits rest on the exercise, never on each set, so that is what settles it.
        var oneEdited = WithExercise(baseline, exercise => exercise with { RestSeconds = 120 });
        var after = Assert.Single(Issues(baseline, oneEdited), issue => issue.Code == "rest_unread");
        Assert.Equal(second.LineId, after.ExerciseLineId);
        Assert.Contains("1 set has", after.Message);

        var bothEdited = oneEdited with
        {
            Workouts = [oneEdited.Workouts[0] with
            {
                Exercises = [oneEdited.Workouts[0].Exercises[0], second with { RestSeconds = 90 }]
            }]
        };
        Assert.DoesNotContain(Issues(baseline, bothEdited), issue => issue.Code == "rest_unread");
    }

    [Fact]
    public void Reading_notices_clear_on_their_target_but_structural_and_info_items_do_not()
    {
        var baseline = Draft(Exercise("", Set(10)));
        var day = baseline.Workouts[0];
        var exercise = day.Exercises[0];
        var edited = WithExercise(baseline, current => current with { SourceName = "EZ-Bar Curl" });
        var edits = ImportReviewEdits.Compare(baseline, edited);

        Assert.True(edits.Reviewed(new ImportReviewIssue("exercise_sets_trimmed", "Check sets.", "warning", 57,
            day.LineId, exercise.LineId)));
        Assert.True(edits.Reviewed(new ImportReviewIssue("day_label_ambiguous", "Check day.", "warning", 57, day.LineId)));
        Assert.True(edits.Reviewed(new ImportReviewIssue("section_without_text", "Check pages.", "warning", 56,
            SourcePageTo: 58)));
        Assert.False(edits.Reviewed(new ImportReviewIssue("section_without_text", "Other pages.", "warning", 90)));
        Assert.False(edits.Reviewed(new ImportReviewIssue("day_name_from_source", "Noted.", "info", 57, day.LineId)));
        Assert.False(edits.Reviewed(new ImportReviewIssue("chunk_day_count", "A day is missing.", "warning", 57)));
        Assert.False(edits.Reviewed(new ImportReviewIssue("program_week_gap", "Week 3 is empty.", "warning", 57, day.LineId)));

        var untouched = ImportReviewEdits.Compare(baseline, baseline);
        Assert.False(untouched.Reviewed(new ImportReviewIssue("exercise_sets_trimmed", "Check sets.", "warning", 57,
            day.LineId, exercise.LineId)));
    }

    [Fact]
    public void Keeping_a_contradiction_as_written_settles_that_item_until_the_draft_is_restored()
    {
        var baseline = Draft(Exercise(TwentyOneRepInstructions, Set(10)), Exercise(TwentyOneRepInstructions, Set(10)));
        var issues = Issues(baseline, baseline).Where(issue => issue.Code == "rep_technique_conflict").ToList();
        Assert.Equal(2, issues.Count);
        Assert.All(issues, issue => Assert.NotNull(issue.KeepKey));

        var kept = baseline with { KeptIssues = [issues[0].KeepKey!] };
        var remaining = Assert.Single(Issues(baseline, kept), issue => issue.Code == "rep_technique_conflict");
        Assert.Equal(issues[1].KeepKey, remaining.KeepKey);
        Assert.True(ImportService.DraftDiffers(kept, baseline));
        Assert.Equal(2, Issues(baseline, baseline).Count(issue => issue.Code == "rep_technique_conflict"));
    }

    [Fact]
    public void Only_a_contradiction_can_be_kept_and_a_removed_exercise_takes_its_answer_with_it()
    {
        var baseline = Draft(Exercise(TwentyOneRepInstructions, Set(10)), Exercise("", Unrested()));
        var conflict = Assert.Single(Issues(baseline, baseline), issue => issue.Code == "rep_technique_conflict");
        var unread = Assert.Single(Issues(baseline, baseline), issue => issue.Code == "rest_unread");
        Assert.Null(unread.KeepKey);

        var gap = new ImportReviewIssue("program_week_gap", "Week 3 is empty.", "warning", 57, baseline.Workouts[0].LineId);
        var forged = $"program_week_gap:{baseline.Workouts[0].LineId}:-";
        var kept = baseline with { KeptIssues = [conflict.KeepKey!, forged, "nonsense", conflict.KeepKey!] };
        Assert.False(ImportReviewEdits.Compare(baseline, kept).Reviewed(gap));
        Assert.Equal([conflict.KeepKey!], ImportReviewEdits.PruneKept(kept).KeptIssues);

        var without = kept with { Workouts = [kept.Workouts[0] with { Exercises = [kept.Workouts[0].Exercises[1]] }] };
        Assert.Null(ImportReviewEdits.PruneKept(without).KeptIssues);
    }

    [Fact]
    public void A_changed_repeat_link_can_be_restored_but_does_not_answer_a_review_item()
    {
        var baseline = Draft(Exercise(TwentyOneRepInstructions, Set(10)));
        var linked = WithExercise(baseline, exercise => exercise with { RepeatRole = "curl-main" });

        Assert.True(ImportService.DraftDiffers(linked, baseline));
        Assert.Contains(Issues(baseline, linked), issue => issue.Code == "rep_technique_conflict");

        var grouped = baseline with { Workouts = [baseline.Workouts[0] with { RepeatGroup = "arms" }] };
        Assert.True(ImportService.DraftDiffers(grouped, baseline));
    }

    [Fact]
    public void Deleting_a_day_answers_an_item_about_its_pages()
    {
        var baseline = Draft(Exercise("", Set(10)));
        var emptied = baseline with { Workouts = [] };

        Assert.True(ImportReviewEdits.Compare(baseline, emptied)
            .Reviewed(new ImportReviewIssue("printed_schedule_mismatch", "Check the schedule.", "warning", 57)));
    }

    [Fact]
    public void A_missing_or_unreadable_baseline_reviews_nothing()
    {
        var draft = Draft(Exercise(TwentyOneRepInstructions, Set(10)));
        var issue = new ImportReviewIssue("exercise_sets_trimmed", "Check sets.", "warning", 57,
            ExerciseLineId: draft.Workouts[0].Exercises[0].LineId);

        Assert.False(ImportReviewEdits.Compare((string?)null, draft).Reviewed(issue));
        Assert.False(ImportReviewEdits.Compare("{not json", draft).Reviewed(issue));
    }

    private static List<ImportReviewIssue> Issues(ImportDraft baseline, ImportDraft current)
        => ImportValidation.ReviewIssues(current, ImportReviewEdits.Compare(baseline, current));

    private static ImportDraft WithExercise(ImportDraft draft, Func<DraftExercise, DraftExercise> change)
    {
        var day = draft.Workouts[0];
        return draft with { Workouts = [day with { Exercises = [change(day.Exercises[0]), .. day.Exercises.Skip(1)] }] };
    }

    private static ImportDraft Draft(params DraftExercise[] exercises)
        => new("High Frequency Full Body",
            [new DraftWorkout(Guid.NewGuid(), 6, "Day 5 Deltoid Focused Full Body", null, null, [.. exercises], SourcePage: 57)]);

    private static DraftExercise Exercise(string notes, params DraftSet[] sets)
        => new(Guid.NewGuid(), "EZ Bar Curl 21s", null, notes, [.. sets], SourcePage: 57);

    private static DraftSet Set(int reps)
        => new(reps, reps, 7, 90, null, null, null, RepsText: reps.ToString(), RestText: "1-2 MIN", SourcePage: 57);

    private static DraftSet Unrested()
        => new(10, 10, 7, null, null, null, null, RestSource: "inferred", RepsText: "10", SourcePage: 57);
}
