namespace Workout.Api.Domain;

/// One finished timed set, as an exercise's hold records see it.
public readonly record struct Hold(int Seconds, double? WeightKg, string LoadModel, string ResistanceMode, string ExerciseName);

/// The longest and the heaviest of a set of holds, by the same reading of a weight as the trophies.
public static class HoldRecords
{
    /// The longest, and among equals the one done with the harder weight.
    public static Hold? Longest(IEnumerable<Hold> holds)
        => First(holds.Where(x => x.Seconds > 0).OrderByDescending(x => x.Seconds).ThenByDescending(x => Hardness(x) ?? double.MinValue));

    /// The one with the most weight, and among equals the longest. Help is not weight, so it has none.
    public static Hold? Heaviest(IEnumerable<Hold> holds)
        => First(holds.Where(x => x.Seconds > 0 && x.WeightKg > 0 && Weighted(x)).OrderByDescending(x => x.WeightKg).ThenByDescending(x => x.Seconds));

    /// The entered weight as effort: more is harder, except that help makes a hold easier. Null when a
    /// weight belongs there and is unknown.
    public static double? Hardness(Hold hold)
        => !Loaded(hold) ? 0
            : ResistanceVariant.LoadIsHelp(hold.LoadModel, hold.ResistanceMode, hold.ExerciseName) ? -hold.WeightKg : hold.WeightKg;

    private static bool Weighted(Hold hold)
        => Loaded(hold) && !ResistanceVariant.LoadIsHelp(hold.LoadModel, hold.ResistanceMode, hold.ExerciseName);

    private static bool Loaded(Hold hold)
        => hold.LoadModel == LoadModels.External || hold.LoadModel == LoadModels.FullBodyweight && hold.ResistanceMode != ResistanceModes.Bodyweight;

    private static Hold? First(IEnumerable<Hold> holds) => holds.Select(x => (Hold?)x).FirstOrDefault();
}
