using Workout.Api.Domain;
using Xunit;

namespace Workout.Tests;

/// A set logged harder than its target effort is re-aimed from its reps to failure (reps + reserve,
/// the Epley/RIR estimate the rest of the policy uses): fewer reps at the same load while that still
/// reaches the prescription, otherwise a lighter load for its minimum.
public sealed class ProgressionRetargetTests
{
    private static SetExposure Exposure(double load, int? reps, double? rpe, int daysAgo = 0)
        => new(Guid.NewGuid(), DateTime.UtcNow.AddDays(-daysAgo), load, reps, rpe);

    [Fact]
    public void A_failure_set_inside_the_range_aims_for_fewer_reps_at_the_same_load()
    {
        // 11 reps at 0 RIR leaves 11 reps to failure; at the 2 RIR target that is 9.
        var result = Progression.SuggestSet(8, 12, 8, [Exposure(50, 11, 10)], ProgressionModes.Normal, 2.5);

        Assert.Equal(50, result.SuggestedLoadKg);
        Assert.Equal(9, result.SuggestedReps);
        Assert.Contains("harder than the target", result.Reason);
    }

    [Fact]
    public void A_failure_set_that_cannot_reach_the_range_at_target_effort_gets_a_lighter_load()
    {
        // 7 to failure at 50 kg: 8 reps at 2 RIR needs about 50 × 37 / 40 = 46.25 kg, so 45 kg.
        var result = Progression.SuggestSet(8, 12, 8, [Exposure(50, 7, 10)], ProgressionModes.Normal, 2.5);

        Assert.Equal(45, result.SuggestedLoadKg);
        Assert.Equal(8, result.SuggestedReps);
        Assert.Contains("lighter", result.Reason);
    }

    [Fact]
    public void An_exact_rep_target_done_too_hard_lowers_the_load_instead_of_the_reps()
    {
        // 8 reps at failure on an 8-rep, 2 RIR set: 60 × 38 / 40 = 57 kg, so 55 kg for 8.
        var result = Progression.SuggestSet(8, 8, 8, [Exposure(60, 8, 10)], ProgressionModes.Normal, 2.5);

        Assert.Equal(55, result.SuggestedLoadKg);
        Assert.Equal(8, result.SuggestedReps);
    }

    [Fact]
    public void Spare_reps_above_a_lower_exact_target_convert_to_load()
    {
        // 8 reps at 2 RIR is 7 reps at the new 3 RIR target, one more than the exact 6 asked
        // for: the spare rep buys load, 100 x 40 / 39 = 102.5 kg for 6, not a capped hold.
        var last = Exposure(100, 8, 8) with { RepMin = 8, RepMax = 8, TargetRpe = 8, HasPrescription = true };
        var result = Progression.SuggestSet(6, 6, 7, [last], ProgressionModes.Normal, 2.5);

        Assert.Equal(102.5, result.SuggestedLoadKg);
        Assert.Equal(6, result.SuggestedReps);
        Assert.Contains("heavier", result.Reason);
    }

    [Fact]
    public void Spare_reps_under_the_same_prescription_do_not_raise_the_load_on_a_hard_set()
    {
        // Same 8-10 at RPE 8 target, logged harder than asked: a hard exposure holds the
        // load, it does not convert the spare reps into a heavier suggestion.
        var last = Exposure(100, 13, 9) with { RepMin = 8, RepMax = 10, TargetRpe = 8, HasPrescription = true };
        var result = Progression.SuggestSet(8, 10, 8, [last], ProgressionModes.Normal, 2.5);

        Assert.Equal(100, result.SuggestedLoadKg);
    }

    [Fact]
    public void A_half_rep_overshoot_trims_one_rep_rather_than_repeating()
    {
        var result = Progression.SuggestSet(8, 12, 8, [Exposure(50, 10, 8.5)], ProgressionModes.Normal, 2.5);

        Assert.Equal(50, result.SuggestedLoadKg);
        Assert.Equal(9, result.SuggestedReps);
    }

    [Fact]
    public void An_available_weight_list_drops_to_a_real_lighter_weight()
    {
        var loads = new LoadOptions(2.5, AvailableLoadsKg: [40, 44, 48, 52]);
        var result = Progression.Suggest(new SetPrescription(8, 12, 8, null, null, null, null),
            [Exposure(52, 6, 10)], ProgressionModes.Normal, loads);

        // 52 × 36 / 40 = 46.8 kg: the heaviest listed weight at or below it.
        Assert.Equal(44, result.SuggestedLoadKg);
        Assert.Equal(8, result.SuggestedReps);
    }

    [Fact]
    public void Without_a_lighter_weight_the_reps_are_aimed_at_what_is_achievable()
    {
        var loads = new LoadOptions(2.5, AvailableLoadsKg: [20]);
        var result = Progression.Suggest(new SetPrescription(8, 12, 8, null, null, null, null),
            [Exposure(20, 6, 10)], ProgressionModes.Normal, loads);

        Assert.Equal(20, result.SuggestedLoadKg);
        Assert.Equal(4, result.SuggestedReps);
    }

    [Fact]
    public void An_easier_rir_target_this_week_trims_reps_from_last_weeks_harder_set()
    {
        // Last week: 10 reps at 1 RIR against a RIR 1 target. This week asks for 3 in reserve.
        var source = new SetExposure(Guid.NewGuid(), DateTime.UtcNow.AddDays(-7), 50, 10, 9, Rir: "1",
            RepMin: 8, RepMax: 12, TargetRir: "1", HasPrescription: true);
        var result = Progression.Suggest(new SetPrescription(8, 12, null, null, null, null, null) { Rir = "3" },
            [source], ProgressionModes.Normal, new LoadOptions(2.5));

        Assert.Equal(50, result.SuggestedLoadKg);
        Assert.Equal(8, result.SuggestedReps);
    }

    [Fact]
    public void Repeatedly_missing_the_minimum_with_unknown_effort_steps_the_load_down()
    {
        var once = Progression.SuggestSet(8, 12, 8, [Exposure(50, 5, null)], ProgressionModes.Normal, 2.5);
        var twice = Progression.SuggestSet(8, 12, 8, [Exposure(50, 5, null), Exposure(50, 5, null, 7)], ProgressionModes.Normal, 2.5);

        Assert.Equal(50, once.SuggestedLoadKg);
        Assert.Equal(47.5, twice.SuggestedLoadKg);
        Assert.Equal(8, twice.SuggestedReps);
    }

    // An 8-rep set printed with no effort target, logged with its reserve, as an imported percentage
    // program records it.
    private static SetExposure Untargeted(double load, int reps, string rir)
        => new(Guid.NewGuid(), DateTime.UtcNow.AddDays(-14), load, reps, 10 - double.Parse(rir), Rir: rir,
            RepMin: 8, RepMax: 8, HasPrescription: true);

    private static SetProgressionSuggestion SuggestUntargeted(SetExposure source)
        => Progression.Suggest(new SetPrescription(8, 8, null, null, null, "72.5%", null), [source],
            ProgressionModes.Normal, new LoadOptions(2.5));

    [Fact]
    public void Far_short_of_an_untargeted_minimum_with_logged_reserve_lowers_the_load()
    {
        // 4 reps at 1 RIR at 50 kg is 5 to failure; 8 reps at the default 2 RIR needs
        // 50 × 35 / 40 = 43.75 kg, so 42.5 kg. Repeating 50 kg for 8 asked for double the reps.
        var top = SuggestUntargeted(Untargeted(50, 4, "1"));
        var second = SuggestUntargeted(Untargeted(40, 6, "1"));
        var third = SuggestUntargeted(Untargeted(40, 5, "1"));

        Assert.Equal(42.5, top.SuggestedLoadKg);
        Assert.Equal(8, top.SuggestedReps);
        Assert.Contains("lighter", top.Reason);
        // 40 × 37 / 40 = 37 kg and 40 × 36 / 40 = 36 kg: both round down to 35 kg.
        Assert.Equal(35, second.SuggestedLoadKg);
        Assert.Equal(35, third.SuggestedLoadKg);
    }

    [Fact]
    public void Short_of_an_untargeted_minimum_with_reserve_to_spare_keeps_the_load()
    {
        // 6 reps at 4 RIR leaves 10 to failure: 8 at the default 2 RIR is within reach.
        var result = SuggestUntargeted(Untargeted(40, 6, "4"));

        Assert.Equal(40, result.SuggestedLoadKg);
        Assert.Equal(8, result.SuggestedReps);
        Assert.DoesNotContain("harder than the target", result.Reason);
    }

    [Fact]
    public void A_set_on_target_effort_is_not_retargeted()
    {
        var result = Progression.SuggestSet(8, 12, 8, [Exposure(50, 10, 8)], ProgressionModes.Normal, 2.5);

        Assert.Equal(50, result.SuggestedLoadKg);
        Assert.Equal(11, result.SuggestedReps);
    }
}
