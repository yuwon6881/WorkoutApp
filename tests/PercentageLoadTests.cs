using Workout.Api.Domain;
using Xunit;

namespace Workout.Tests;

public sealed class PercentageLoadTests
{
    private static readonly LoadOptions Step = new(2.5);

    private static SetPrescription Plan(string? load, double? rpe = null, bool warmup = false)
        => new(3, 3, rpe, 180, null, load, null, Warmup: warmup);

    private static SetProgressionSuggestion Engine(double? load, bool hasHistory)
        => new(load, 3, "engine reason", hasHistory ? Guid.NewGuid() : null, hasHistory ? DateTime.UtcNow : null, ProgressionModes.Normal, null);

    [Theory]
    [InlineData("85% of your top set")]
    [InlineData("85% of the weight you used on your previous set")]
    public void Written_backoff_preserves_the_reference_even_with_history(string load)
    {
        var result = PercentageLoad.Apply(Plan(load), Engine(60, true), 100, Step);
        Assert.Null(result.SuggestedLoadKg);
        Assert.Contains("earlier set", result.Reason);
    }

    [Theory]
    [InlineData("75%", 75, 75)]
    [InlineData("75% 1RM", 75, 75)]
    [InlineData("80-85%", 80, 85)]
    [InlineData("82.5–87.5% 1RM", 82.5, 87.5)]
    [InlineData("100-105%", 100, 105)]
    public void Reads_the_printed_percentage_or_band(string text, double low, double high)
    {
        var band = PercentageLoad.Parse(text);
        Assert.Equal(low, band!.Value.Low);
        Assert.Equal(high, band.Value.High);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("add weight if needed")]
    [InlineData("140 kg")]
    [InlineData("150%")]
    [InlineData("85-80%")]
    public void Leaves_other_load_text_alone(string? text) => Assert.Null(PercentageLoad.Parse(text));

    [Fact]
    public void A_back_off_set_follows_its_percentage_whatever_the_last_load_was()
    {
        var result = PercentageLoad.Apply(Plan("75%"), Engine(60, true), 100, Step);

        Assert.Equal(75, result.SuggestedLoadKg);
        Assert.Equal(3, result.SuggestedReps);
        Assert.Contains("75%", result.Reason);
    }

    [Fact]
    public void A_percentage_back_off_lands_on_a_weight_the_gym_has()
    {
        var gym = new LoadOptions(0, AvailableLoadsKg: [60, 64, 68, 72, 80]);
        // 75% of 100 kg is 75 kg; the nearest dumbbell pair is 72, and each band end is a listed weight too.
        Assert.Equal(72, PercentageLoad.Apply(Plan("75%"), Engine(60, true), 100, gym).SuggestedLoadKg);
        var band = PercentageLoad.Apply(Plan("65-75%"), Engine(60, true), 100, gym).PercentBand!;
        Assert.Equal((64.0, 72.0), (band.LowerKg, band.UpperKg));
        // A back-off read as a percentage of the top set has no load of its own to snap.
        Assert.Null(PercentageLoad.Apply(Plan("85% of your top set"), Engine(60, true), 100, gym).SuggestedLoadKg);
    }

    [Fact]
    public void A_week_with_a_higher_percentage_raises_the_load()
    {
        var week1 = PercentageLoad.Apply(Plan("70%"), Engine(70, true), 140, Step);
        var week2 = PercentageLoad.Apply(Plan("80%"), Engine(70, true), 140, Step);

        Assert.Equal(97.5, week1.SuggestedLoadKg);
        Assert.Equal(112.5, week2.SuggestedLoadKg);
    }

    [Fact]
    public void A_top_set_uses_the_middle_of_its_band_and_keeps_its_effort_target_whatever_the_history_says()
    {
        foreach (var last in new double?[] { null, 70, 87.5, 95 })
        {
            var result = PercentageLoad.Apply(Plan("82.5-87.5%", 8.5), Engine(last, last is not null), 100, Step);

            Assert.Equal(85, result.SuggestedLoadKg);
            Assert.Equal(3, result.SuggestedReps);
            Assert.Contains("Middle of the band", result.Reason);
            Assert.Contains("estimated 1RM", result.Reason);
            Assert.Contains("target effort", result.Reason);
            Assert.DoesNotContain("correct your 1RM", result.Reason);
        }
    }

    [Fact]
    public void A_band_publishes_the_weight_at_each_end_so_the_lifter_can_choose_one()
    {
        var result = PercentageLoad.Apply(Plan("85-90%", 8), Engine(100, true), 117.5, Step);

        // 85% of 117.5 is 99.9, 87.5% is 102.8 and 90% is 105.75, each on the 2.5 kg grid.
        Assert.Equal(102.5, result.SuggestedLoadKg);
        Assert.Equal(new PercentBandLoads(100, 102.5, 105), result.PercentBand);
    }

    [Fact]
    public void A_single_percentage_an_opener_or_a_missing_max_offers_no_band()
    {
        Assert.Null(PercentageLoad.Apply(Plan("75%"), Engine(60, true), 100, Step).PercentBand);
        Assert.Null(PercentageLoad.Apply(Plan("80-85%"), Engine(60, true), null, Step).PercentBand);
        var opener = new SetPrescription(1, 1, null, 180, null, "100-105%", "Start with 100%");
        Assert.Null(PercentageLoad.Apply(opener, Engine(60, true), 100, Step).PercentBand);
    }

    [Fact]
    public void Without_a_one_rep_max_the_load_stays_blank_instead_of_borrowing_ordinary_progression()
    {
        var result = PercentageLoad.Apply(Plan("75%"), Engine(60, true), null, Step);

        Assert.Null(result.SuggestedLoadKg);
        Assert.Equal(3, result.SuggestedReps);
        Assert.Contains("Log a working set", result.Reason);
    }

    [Fact]
    public void The_programs_reps_replace_the_progression_reps()
    {
        var engine = Engine(60, true) with { SuggestedReps = 8 };

        Assert.Equal(3, PercentageLoad.Apply(Plan("75%"), engine, 100, Step).SuggestedReps);
    }

    [Fact]
    public void Warm_ups_plain_loads_and_reps_only_movements_are_left_alone()
    {
        var engine = Engine(60, true);
        Assert.Same(engine, PercentageLoad.Apply(Plan("75%", warmup: true), engine, 100, Step));
        Assert.Same(engine, PercentageLoad.Apply(Plan("RPE note"), engine, 100, Step));
        var repsOnly = engine with { ResistanceMode = ResistanceModes.RepsOnly };
        Assert.Same(repsOnly, PercentageLoad.Apply(Plan("75%"), repsOnly, 100, Step));
    }

    [Fact]
    public void A_one_rep_max_is_estimated_from_the_best_recent_heavy_set()
    {
        SetExposure Hit(double load, int reps, double? rpe, int daysAgo)
            => new(Guid.NewGuid(), DateTime.UtcNow.AddDays(-daysAgo), load, reps, rpe);

        var estimate = PercentageLoad.EstimateOneRepMax([Hit(100, 5, 8, 3), Hit(60, 15, 8, 1), Hit(90, 5, 8, 10)]);

        Assert.Equal(100 * (1 + 7 / 30.0), estimate!.Value, 6);
        Assert.Null(PercentageLoad.EstimateOneRepMax([Hit(40, 15, 8, 1)]));
        Assert.Null(PercentageLoad.EstimateOneRepMax([]));
    }

    [Fact]
    public void Five_plus_reserve_is_not_a_precise_heavy_set_estimate()
    {
        var easy = new SetExposure(Guid.NewGuid(), DateTime.UtcNow, 100, 5, null, Rir: "5+");
        Assert.Null(PercentageLoad.EstimateOneRepMax([easy]));
    }

    [Fact]
    public void Moderate_rep_working_sets_and_older_history_still_estimate_one_rep_max()
    {
        var moderateReps = new SetExposure(Guid.NewGuid(), DateTime.UtcNow.AddDays(-7), 100, 8, 8);
        Assert.Equal(100 * (1 + 10 / 30.0), PercentageLoad.EstimateOneRepMax([moderateReps])!.Value, 6);

        var older = new SetExposure(Guid.NewGuid(), DateTime.UtcNow.AddDays(-180), 120, 5, 8);
        Assert.Equal(120 * (1 + 7 / 30.0), PercentageLoad.EstimateOneRepMax([older])!.Value, 6);
    }

    [Theory]
    [InlineData(14, 1)]
    [InlineData(35, .9)]
    [InlineData(70, .8)]
    [InlineData(200, .7)]
    public void Time_away_eases_the_one_rep_max_a_percentage_is_taken_of(int daysAway, double kept)
    {
        var now = DateTime.UtcNow;
        var peak = new SetExposure(Guid.NewGuid(), now.AddDays(-daysAway), 100, 5, 8);
        var full = 100 * (1 + 7 / 30.0);

        Assert.Equal(full * kept, PercentageLoad.EstimateOneRepMax([peak], now)!.Value, 6);

        // The first session back sets the new level; the peak from before the break does not return with it.
        var back = new SetExposure(Guid.NewGuid(), now.AddDays(-2), 80, 5, 8);
        var expected = Math.Max(80 * (1 + 7 / 30.0), full * (daysAway - 2 >= 28 ? kept : 1));
        Assert.Equal(expected, PercentageLoad.EstimateOneRepMax([peak, back], now)!.Value, 6);
    }

    [Fact]
    public void A_percentage_load_says_when_it_was_eased_for_time_away()
    {
        Assert.Equal("Back after 35 days away: middle of the band: 80-90% of your estimated 1RM, eased for the time off.",
            PercentageLoad.Apply(Plan("80-90%"), Engine(100, true), 90, Step, 35).Reason);
        Assert.DoesNotContain("away", PercentageLoad.Apply(Plan("80-90%"), Engine(100, true), 90, Step, 20).Reason);
    }

    [Fact]
    public void A_relative_top_set_percentage_never_borrows_a_one_rep_max_or_history_load()
    {
        var result = PercentageLoad.Apply(Plan("60% of top set"), Engine(100, true), 100, Step);
        Assert.Null(result.SuggestedLoadKg);
    }

    [Fact]
    public void Testing_opener_follows_the_printed_start_instruction()
    {
        var plan = Plan("100-105%") with { Notes = "Start with 100% and increase by 2.5% every attempt." };
        Assert.Equal(100, PercentageLoad.Apply(plan, Engine(90, true), 100, Step).SuggestedLoadKg);
    }
}
