using Workout.Api.Domain;
using Xunit;

namespace Workout.Tests;

public sealed class BodyweightProgressionTests
{
    [Fact]
    public void Small_weigh_in_changes_do_not_reset_unrated_rep_progression()
    {
        var history = new[]
        {
            Plain(9, 1) with { SystemLoadKg = 80.2, Rpe = null },
            Plain(9, 8) with { SystemLoadKg = 80, Rpe = null },
        };

        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8), history,
            ProgressionModes.Normal, 2.5, null, ResistanceModes.Bodyweight, 80.1);

        Assert.Equal(10, result.SuggestedReps);
    }

    [Fact]
    public void Weighted_pull_up_suggestions_keep_the_previous_plate_weight_separate_from_total_resistance()
    {
        var last = Exposure(79.5, 10, 1) with { LoadKg = 10 };
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12), [last],
            ProgressionModes.Normal, 2.5, null, ResistanceModes.Added, 69.5);

        Assert.Equal(10, result.SuggestedLoadKg);
        Assert.Equal(10, result.PreviousLoadKg);
        Assert.Equal(79.5, result.PreviousSystemLoadKg);
        Assert.Equal(11, result.SuggestedReps);
    }

    [Fact]
    public void A_lower_rep_target_never_rounds_the_added_weight_below_what_was_already_used()
    {
        // +4 kg x 8 at 2 RIR (71.21 kg total at 67.21 kg bodyweight), now 6 reps at RPE 7 and
        // 68.2 kg bodyweight. Holding total resistance leaves +3 kg, which the 2.5 kg step
        // floored to +2.5; the +4 already used still predicts 6 reps, so it is kept.
        var last = Exposure(71.21, 8, 8) with { LoadKg = 4, RepMin = 8, RepMax = 8, TargetRpe = 8 };
        var result = BodyweightProgression.Suggest(Harness.Set(6, 6, 7), [last],
            ProgressionModes.Normal, 2.5, null, ResistanceModes.Added, 68.2);

        Assert.Equal(4, result.SuggestedLoadKg);
        Assert.Equal(6, result.SuggestedReps);
        Assert.Equal(72.2, result.SuggestedSystemLoadKg!.Value, 6);
    }

    [Fact]
    public void A_heavier_weigh_in_never_rounds_the_assistance_above_what_was_already_used()
    {
        // 20 kg of help x 10 at 2 RIR at 80 kg bodyweight (60 kg moved), now 81 kg. Holding the
        // total asks for 21 kg of help, which the 2.5 kg step rounds up to 22.5: more help than
        // last time. The 20 kg already used still predicts 9 reps, so it is kept, and the extra
        // 1 kg moved is worth less than a rep, so the policy's next rep stands.
        var last = Exposure(60, 10, 3) with { ResistanceMode = ResistanceModes.Assistance, LoadKg = 20 };
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8), [last],
            ProgressionModes.Normal, 2.5, null, ResistanceModes.Assistance, 81);

        Assert.Equal(20, result.SuggestedLoadKg);
        Assert.Equal(61, result.SuggestedSystemLoadKg!.Value, 6);
        Assert.Equal(11, result.SuggestedReps);
        Assert.Contains("Kept your last assistance", result.Reason);
    }

    [Fact]
    public void A_weight_list_starting_above_zero_can_still_ease_a_weighted_dip_back_to_bodyweight()
    {
        // Two hard sessions at +5 kg ask for one step lighter. The list names +5, +10 and +15 kg,
        // but bodyweight alone is always on hand, as it is with an increment.
        var hard = Exposure(85, 8, 3) with { LoadKg = 5, Rpe = 9.5 };
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8), [hard, hard with { SessionId = Guid.NewGuid(), CompletedAt = hard.CompletedAt.AddDays(-3) }],
            ProgressionModes.Normal, 2.5, null, ResistanceModes.Added, 80, [5, 10, 15]);

        Assert.Equal(0, result.SuggestedLoadKg);
        Assert.Equal(80, result.SuggestedSystemLoadKg);
    }

    [Fact]
    public void Alternating_heavy_and_light_days_keep_their_own_bodyweight_load_evidence()
    {
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8),
            [Exposure(80, 12, 1), Exposure(60, 20, 4) with { RepMin = 15, RepMax = 20 }, Exposure(80, 12, 8)],
            ProgressionModes.Conservative, 2.5, null, ResistanceModes.Added, 80);
        Assert.Equal(2.5, result.SuggestedLoadKg);
        Assert.Equal(82.5, result.SuggestedSystemLoadKg);
        Assert.False(result.IsBodyweightAdjustment);
    }

    [Fact]
    public void Hard_exposures_at_different_bodyweight_resistances_never_combine_into_a_deload()
    {
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8),
            [Exposure(80, 8, 1) with { Rpe = 9 }, Exposure(75, 8, 8) with { Rpe = 9 }],
            ProgressionModes.Normal, 2.5, null, ResistanceModes.Assistance, 80);
        // One hard exposure, not a deload: 8 reps at RPE 9 against a 2 RIR target needs a little help.
        Assert.Equal(2.5, result.SuggestedLoadKg);
        Assert.Equal(77.5, result.SuggestedSystemLoadKg);
        Assert.DoesNotContain("Deload", result.Reason);
    }

    [Fact]
    public void A_missing_historical_snapshot_does_not_borrow_a_later_or_older_weight()
    {
        var newest = Exposure(80, 12, 1) with { SystemLoadKg = null, LoadKg = 10 };
        var older = Exposure(85, 12, 8) with { LoadKg = 5 };
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8), [newest, older],
            ProgressionModes.Normal, 2.5, null, ResistanceModes.Added, 80);
        // The added weight is repeated as logged and totalled with today's weight alone; the older
        // session's total is never used to claim a step from a session that has none.
        Assert.Equal(10, result.SuggestedLoadKg);
        Assert.Equal(90, result.SuggestedSystemLoadKg);
        Assert.Equal(12, result.SuggestedReps);
        Assert.Contains("Add weight when", result.Reason);
    }

    [Fact]
    public void Available_assistance_weights_still_determine_the_suggested_input()
    {
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8), [Exposure(60, 10, 1)],
            ProgressionModes.Normal, 2.5, null, ResistanceModes.Assistance, 85, [0, 10, 25, 40]);
        Assert.Equal(25, result.SuggestedLoadKg);
        Assert.Equal(60, result.SuggestedSystemLoadKg);
    }

    private static SetExposure Exposure(double load, int reps, int daysAgo) => new(Guid.NewGuid(),
        DateTime.UtcNow.AddDays(-daysAgo), 0, reps, 8, load, ResistanceModes.Added,
        RepMin: 8, RepMax: 12, TargetRpe: 8, HasPrescription: true);

    [Fact]
    public void Missing_current_weight_builds_reps_at_the_entered_weight_without_claiming_a_total()
    {
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8), [Exposure(80, 10, 1) with { LoadKg = 5 }],
            ProgressionModes.Normal, 2.5, null, ResistanceModes.Added, null);
        Assert.Equal(11, result.SuggestedReps);
        Assert.Equal(5, result.SuggestedLoadKg);
        Assert.Null(result.SuggestedSystemLoadKg);
        Assert.Contains("total resistance can't be estimated", result.Reason);
    }

    [Theory]
    [InlineData(ResistanceModes.Bodyweight)]
    [InlineData(ResistanceModes.Assistance)]
    public void Without_a_weigh_in_reps_still_progress_and_nothing_counts_as_a_first_session(string mode)
    {
        var history = new[] { 9, 8 }.Select((reps, index) => Exposure(80, reps, 3 + 3 * index) with
        {
            ResistanceMode = mode, SystemLoadKg = null, LoadKg = mode == ResistanceModes.Bodyweight ? null : 20
        }).ToList();
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8), history,
            ProgressionModes.Normal, 2.5, null, mode, null);
        Assert.Equal(10, result.SuggestedReps);
        Assert.NotNull(result.SourceSessionId);
        Assert.Equal(mode == ResistanceModes.Bodyweight ? null : (double?)20, result.SuggestedLoadKg);
        Assert.Null(result.SuggestedSystemLoadKg);
    }

    private static SetExposure Plain(int reps, int daysAgo, double rpe = 8) => new(Guid.NewGuid(),
        DateTime.UtcNow.AddDays(-daysAgo), null, reps, rpe, 80, ResistanceModes.Bodyweight,
        RepMin: 8, RepMax: 12, TargetRpe: 8, HasPrescription: true);

    // Trend weight moves a little nearly every day. A change worth less than a whole rep at the
    // set's effort must not replace the policy's progression with a re-estimate of the last reps.
    [Theory]
    [InlineData(80.0)]
    [InlineData(79.9)]
    [InlineData(80.1)]
    [InlineData(79.0)]
    [InlineData(81.0)]
    public void A_small_bodyweight_change_keeps_plain_bodyweight_reps_progressing(double today)
    {
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8), [Plain(9, 3), Plain(8, 6)],
            ProgressionModes.Normal, 0, null, ResistanceModes.Bodyweight, today);
        Assert.Equal(10, result.SuggestedReps);
        Assert.Equal(today, result.SuggestedSystemLoadKg);
        Assert.False(result.IsBodyweightAdjustment);
        Assert.Contains("one more rep", result.Reason);
    }

    // A real change moves the progressed target, not the last session's reps: lighter adds only the
    // whole reps it earns, heavier takes away at least what it costs.
    [Theory]
    [InlineData(76, 12)]
    [InlineData(78, 11)]
    [InlineData(83, 8)]
    [InlineData(84, 8)]
    public void A_real_bodyweight_change_adjusts_the_progressed_reps(double today, int expected)
    {
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8), [Plain(9, 3), Plain(8, 6)],
            ProgressionModes.Normal, 0, null, ResistanceModes.Bodyweight, today);
        Assert.Equal(expected, result.SuggestedReps);
        Assert.True(result.IsBodyweightAdjustment);
        Assert.Contains("bodyweight changed", result.Reason);
    }

    [Fact]
    public void A_small_bodyweight_change_keeps_the_hard_exposure_rule()
    {
        var result = BodyweightProgression.Suggest(Harness.Set(8, 12, 8), [Plain(10, 3, 10)],
            ProgressionModes.Normal, 0, null, ResistanceModes.Bodyweight, 79.8);
        Assert.Equal(8, result.SuggestedReps);
        Assert.Contains("harder than the target", result.Reason);
    }

    // Plain bodyweight has no load to add, so beating the top of the range must never ask for fewer
    // reps than were just done: the target stays at what the lifter achieved.
    [Theory]
    [InlineData(null)]
    [InlineData(80.0)]
    public void Beating_the_top_of_the_range_never_asks_for_fewer_reps(double? lastSystemLoad)
    {
        var last = new SetExposure(Guid.NewGuid(), DateTime.UtcNow.AddDays(-4), null, 8, null, lastSystemLoad,
            ResistanceModes.Bodyweight, "3", 4, 6, null, "3", false, true);
        var result = BodyweightProgression.Suggest(new SetPrescription(4, 6, null, 90, null, null, null, Rir: "3"),
            [last], ProgressionModes.Normal, 0, null, ResistanceModes.Bodyweight, 80);
        Assert.True(result.SuggestedReps >= 8, $"suggested {result.SuggestedReps}: {result.Reason}");
    }

    // A loadless set can only progress in reps, so reps done with reserve to spare past the target
    // effort carry forward: 15 reps with 4 in reserve against a 1 RIR target is not asked for again.
    [Theory]
    [InlineData("4", 18)]
    [InlineData("3", 17)]
    [InlineData("2", 15)]
    [InlineData("1", 15)]
    public void Spare_reserve_on_a_loadless_set_moves_the_reps_forward(string loggedRir, int expected)
    {
        var last = new SetExposure(Guid.NewGuid(), DateTime.UtcNow.AddDays(-4), null, 15, null, 80,
            ResistanceModes.Bodyweight, loggedRir, 12, 15, null, "1", false, true);
        var result = BodyweightProgression.Suggest(new SetPrescription(12, 15, null, 90, null, null, null, Rir: "1"),
            [last], ProgressionModes.Normal, 0, null, ResistanceModes.Bodyweight, 80);
        Assert.Equal(expected, result.SuggestedReps);
    }
}
