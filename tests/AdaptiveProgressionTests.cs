using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class AdaptiveProgressionTests
{
    private static SetExposure Exposure(double load, int reps, double? rpe, int daysAgo = 0)
        => new(Guid.NewGuid(), DateTime.UtcNow.AddDays(-daysAgo), load, reps, rpe);

    [Fact]
    public void A_first_exposure_keeps_load_unknown_and_starts_at_the_minimum()
    {
        var result = Progression.SuggestSet(8, 12, 8, [], ProgressionModes.Normal, 2.5, 17);

        Assert.Null(result.SuggestedLoadKg);
        Assert.Equal(8, result.SuggestedReps);
        Assert.Equal(17, result.NutritionContextRevision);
    }

    [Fact]
    public void A_success_below_the_top_adds_one_rep_at_the_same_load()
    {
        var result = Progression.SuggestSet(8, 12, 8, [Exposure(40, 10, 8)], ProgressionModes.Normal, 2.5);

        Assert.Equal(40, result.SuggestedLoadKg);
        Assert.Equal(11, result.SuggestedReps);
    }

    [Fact]
    public void A_modest_step_can_aim_one_rep_above_the_estimate_within_a_narrow_range()
    {
        var result = Progression.SuggestSet(6, 8, 8, [Exposure(40, 8, 8)], ProgressionModes.Normal, 2.5);

        Assert.Equal(6, result.SuggestedReps);
        Assert.False(result.IsRepRangeTransition);
        Assert.Equal(42.5, result.SuggestedLoadKg);
    }

    [Theory]
    [InlineData(ProgressionModes.Normal, 1)]
    [InlineData(ProgressionModes.Conservative, 2)]
    [InlineData(ProgressionModes.Preservation, 2)]
    public void A_top_of_range_load_increase_uses_the_mode_threshold(string mode, int required)
    {
        var history = Enumerable.Range(0, required)
            .Select(daysAgo => Exposure(40, 12, 8, daysAgo)).ToList();

        var result = Progression.SuggestSet(8, 12, 8, history, mode, 2.5);

        Assert.Equal(42.5, result.SuggestedLoadKg);
        Assert.Equal(9, result.SuggestedReps);
        Assert.Contains($"{required} qualified", result.Reason);
    }

    [Fact]
    public void Missing_rpe_repeats_the_last_reps_without_advancing_a_streak()
    {
        var result = Progression.SuggestSet(8, 12, 8,
            [Exposure(40, 12, null), Exposure(40, 12, 8)], ProgressionModes.Normal, 2.5);

        Assert.Equal(40, result.SuggestedLoadKg);
        Assert.Equal(12, result.SuggestedReps);
        Assert.Contains("No actual RPE", result.Reason);
    }

    [Fact]
    public void Slightly_too_hard_effort_trims_a_rep_and_resets_a_qualified_streak()
    {
        var result = Progression.SuggestSet(8, 12, 8,
            [Exposure(40, 12, 8.5), Exposure(40, 12, 8)], ProgressionModes.Normal, 2.5);

        Assert.Equal(40, result.SuggestedLoadKg);
        Assert.Equal(11, result.SuggestedReps);
        Assert.Contains("harder than the target", result.Reason);
    }

    [Fact]
    public void Hard_exposures_retarget_then_reduce_then_deload()
    {
        // 7 reps at 1 RIR cannot reach 8 at 2 RIR on 40 kg: 40 × 38 / 40 = 38 → 37.5 kg first.
        var first = Progression.SuggestSet(8, 12, 8, [Exposure(40, 7, 9)], ProgressionModes.Normal, 2.5);
        var second = Progression.SuggestSet(8, 12, 8, [Exposure(40, 7, 9), Exposure(40, 7, 9, 7)], ProgressionModes.Normal, 2.5);
        var third = Progression.SuggestSet(8, 12, 8,
            [Exposure(40, 7, 9), Exposure(40, 7, 9, 7), Exposure(40, 7, 9, 14), Exposure(40, 12, 8, 21)], ProgressionModes.Normal, 2.5);

        Assert.Equal(37.5, first.SuggestedLoadKg);
        Assert.Equal(8, first.SuggestedReps);
        Assert.Equal(37.5, second.SuggestedLoadKg);
        Assert.Equal(35, third.SuggestedLoadKg);
        Assert.True(third.Reason.Contains("Deload", StringComparison.Ordinal));
    }

    [Fact]
    public void Reps_only_movements_do_not_invent_a_load_progression()
    {
        var result = Progression.SuggestSet(10, 20, 8, [Exposure(0, 20, 8)], ProgressionModes.Normal, 2.5,
            resistanceMode: ResistanceModes.RepsOnly);

        Assert.Null(result.SuggestedLoadKg);
        Assert.Equal(20, result.SuggestedReps);
    }

    [Fact]
    public void A_bodyweight_history_without_a_snapshot_cannot_be_used_as_system_load()
    {
        var result = Progression.SuggestSet(8, 12, 8,
            [Exposure(20, 12, 8)], ProgressionModes.Normal, 2.5,
            resistanceMode: ResistanceModes.Added, suggestedLoad: exposure => exposure.SystemLoadKg);

        Assert.Null(result.SuggestedLoadKg);
        Assert.Equal(8, result.SuggestedReps);
    }

    [Fact]
    public void Missing_or_neutral_effort_never_leaves_the_prescription_range()
    {
        var missing = Progression.SuggestSet(8, 10, 8, [Exposure(40, 15, null)], ProgressionModes.Normal, 2.5);
        var neutral = Progression.SuggestSet(8, 10, 8, [Exposure(40, 2, 8.5)], ProgressionModes.Normal, 2.5);
        Assert.InRange(missing.SuggestedReps, 8, 10);
        Assert.InRange(neutral.SuggestedReps, 8, 10);
    }

    [Fact]
    public void An_older_heavier_success_never_increases_the_deload_weight()
    {
        var result = Progression.SuggestSet(8, 12, 8,
            [Exposure(42.5, 7, 9), Exposure(42.5, 7, 9, 7), Exposure(42.5, 7, 9, 14), Exposure(50, 12, 8, 21)],
            ProgressionModes.Normal, 2.5);
        Assert.Equal(37.5, result.SuggestedLoadKg);
    }

    [Fact]
    public void Fourth_hard_exposure_deloads_from_the_current_failed_weight()
    {
        var result = Progression.SuggestSet(8, 12, 8,
            [
                Exposure(37.5, 7, 9),
                Exposure(37.5, 7, 9, 7),
                Exposure(42.5, 7, 9, 14),
                Exposure(42.5, 7, 9, 21),
                Exposure(50, 12, 8, 28)
            ],
            ProgressionModes.Normal, 2.5);

        Assert.Equal(32.5, result.SuggestedLoadKg);
        Assert.Contains("Reducing another 7.5%", result.Reason);
    }

    [Fact]
    public void Nutrition_mode_uses_the_boundary_and_requires_a_qualified_observed_window()
    {
        var now = DateTime.UtcNow;
        NutritionTrainingContext Context(double? target, double? observed, int? window, DateTime retrieved)
            => new("subject", 4, "UTC", "lose", false, target, observed, window, 80, null, 79, null, retrieved, true);

        Assert.Equal(ProgressionModes.Conservative, NutritionContextService.Mode(Context(.749, null, null, now), now));
        Assert.Equal(ProgressionModes.Preservation, NutritionContextService.Mode(Context(.75, null, null, now), now));
        Assert.Equal(ProgressionModes.Preservation, NutritionContextService.Mode(Context(null, .75, 14, now), now));
        // An unqualified trend is not used, but a cut with no rate to go by is still a deficit.
        Assert.Equal(ProgressionModes.Conservative, NutritionContextService.Mode(Context(null, .75, 7, now), now));
        Assert.Equal(ProgressionModes.Conservative, NutritionContextService.Mode(Context(null, null, null, now), now));
        Assert.Equal(ProgressionModes.Normal, NutritionContextService.Mode(Context(null, 0, 14, now), now));
        Assert.Equal(ProgressionModes.Normal, NutritionContextService.Mode(Context(null, -.2, 14, now), now));
        Assert.Equal(ProgressionModes.Normal, NutritionContextService.Mode(Context(null, null, null, now) with { EffectiveGoal = "gain" }, now));
        Assert.Equal(ProgressionModes.Normal, NutritionContextService.Mode(new NutritionTrainingContext("subject", 4, "UTC", "lose", true, .5, null, null, 80, null, 79, null, now, true), now));
        Assert.Equal(ProgressionModes.Conservative, NutritionContextService.Mode(Context(.5, null, null, now.AddDays(-6).AddHours(-23)), now));
        Assert.Equal(ProgressionModes.Normal, NutritionContextService.Mode(Context(.5, null, null, now.AddDays(-8)), now));
    }

    [Fact]
    public void One_hard_exposure_aims_for_the_reps_its_effort_allows()
    {
        // 11 reps at 1 RIR is 12 to failure; at the 2 RIR target that is 10.
        var result = Progression.SuggestSet(8, 12, 8, [Exposure(50, 11, 9)], ProgressionModes.Normal, 2.5);
        Assert.Equal(50, result.SuggestedLoadKg);
        Assert.Equal(10, result.SuggestedReps);
        Assert.Contains("harder than the target", result.Reason);
    }

    // A steep deficit slows overload rather than stopping it: each new rep at the target effort is
    // repeated once before the next is asked for.
    [Fact]
    public void Preservation_consolidates_a_rep_at_the_target_effort_then_adds_one()
    {
        var one = Progression.SuggestSet(8, 12, 8, [Exposure(50, 10, 8)], ProgressionModes.Preservation, 2.5);
        Assert.Equal(50, one.SuggestedLoadKg);
        Assert.Equal(10, one.SuggestedReps);
        Assert.Contains("consolidate", one.Reason);

        var two = Progression.SuggestSet(8, 12, 8, [Exposure(50, 10, 8), Exposure(50, 10, 8, 7)], ProgressionModes.Preservation, 2.5);
        Assert.Equal(50, two.SuggestedLoadKg);
        Assert.Equal(11, two.SuggestedReps);
        Assert.Contains("deficit", two.Reason);
    }

    [Fact]
    public void Preservation_adds_a_rep_at_once_after_a_set_easier_than_its_target()
    {
        var result = Progression.SuggestSet(8, 12, 8, [Exposure(50, 10, 7)], ProgressionModes.Preservation, 2.5);
        Assert.Equal(50, result.SuggestedLoadKg);
        Assert.Equal(11, result.SuggestedReps);
    }

    [Fact]
    public void Preservation_missing_effort_or_unspecified_target_still_progresses_on_repeated_results()
    {
        var once = Progression.SuggestSet(8, 12, 8, [Exposure(50, 10, null)], ProgressionModes.Preservation, 2.5);
        Assert.Equal(10, once.SuggestedReps);
        var missingEffort = Progression.SuggestSet(8, 12, 8,
            [Exposure(50, 10, null), Exposure(50, 10, null, 7)], ProgressionModes.Preservation, 2.5);
        Assert.Equal(50, missingEffort.SuggestedLoadKg);
        Assert.Equal(11, missingEffort.SuggestedReps);

        var unspecifiedOnce = Progression.SuggestSet(8, 12, null, [Exposure(50, 10, 7)], ProgressionModes.Preservation, 2.5);
        Assert.Equal(10, unspecifiedOnce.SuggestedReps);
        var unspecifiedTarget = Progression.SuggestSet(8, 12, null,
            [Exposure(50, 10, 7), Exposure(50, 10, 7, 7)], ProgressionModes.Preservation, 2.5);
        Assert.Equal(50, unspecifiedTarget.SuggestedLoadKg);
        Assert.Equal(11, unspecifiedTarget.SuggestedReps);
    }

    [Fact]
    public void Preservation_prescription_or_load_change_breaks_continuity()
    {
        var loadChanged = Progression.SuggestSet(8, 12, 8,
            [Exposure(50, 10, 8), Exposure(52.5, 10, 8, 7)], ProgressionModes.Preservation, 2.5);
        Assert.Equal(50, loadChanged.SuggestedLoadKg);
        Assert.Equal(10, loadChanged.SuggestedReps);

        var prescChanged = Progression.SuggestSet(8, 12, 8,
            [Exposure(50, 10, 8), Exposure(50, 10, 8, 7) with { RepMin = 10, HasPrescription = true }], ProgressionModes.Preservation, 2.5);
        Assert.Equal(50, prescChanged.SuggestedLoadKg);
        Assert.Equal(10, prescChanged.SuggestedReps);
    }

    // A lifter who always does what is suggested at exactly the target effort keeps overloading in
    // every tier, and a deeper deficit only slows the pace.
    [Fact]
    public void An_on_target_lifter_keeps_overloading_in_every_deficit_tier()
    {
        (double Load, int Reps) Run(string mode)
        {
            var history = new List<SetExposure>();
            var start = DateTime.UtcNow.AddDays(-40);
            double load = 60; var reps = 8;
            for (var session = 0; session < 12; session++)
            {
                var done = start.AddDays(3 * session);
                history.Insert(0, new SetExposure(Guid.NewGuid(), done, load, reps, 8));
                var next = Progression.Suggest(Harness.Set(8, 12, 8), history, mode, new LoadOptions(2.5), now: done.AddDays(3));
                (load, reps) = (next.SuggestedLoadKg ?? load, next.SuggestedReps);
            }
            return (load, reps);
        }

        var normal = Run(ProgressionModes.Normal);
        var conservative = Run(ProgressionModes.Conservative);
        var preservation = Run(ProgressionModes.Preservation);

        Assert.True(preservation.Load > 60, $"Preservation stalled at {preservation.Load} x {preservation.Reps}.");
        Assert.True(conservative.Load >= preservation.Load);
        Assert.True(normal.Load >= conservative.Load);
    }
}
