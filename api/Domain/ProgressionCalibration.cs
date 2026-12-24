namespace Workout.Api.Domain;

/// Two evidence rules that sit on top of double progression: a set far easier than its target
/// calibrates faster (capped), and a stall at the target effort is not left to repeat forever.
internal static class ProgressionCalibration
{
    private const double ExtraReserve = 2;
    public const int MaxExtraReps = 3;
    private const double MaxJump = 1.1;
    public const int PlateauSessions = 4;
    private const double PlateauReset = .95;

    /// Only in normal mode, only with a known target, and only when the set was easier than both the
    /// new target and the target it was performed against. A "5+" reserve is a lower bound, so the
    /// caps below matter more than the estimate. Reps done past the top of the range are reserve the
    /// set never needed, so twenty reps at the target effort on an 8-10 set count as far easier too.
    /// Reserve that only later sets showed may add reps, but a load jump waits for the set's own result.
    public static bool Applies(string mode, SetExposure source, double? goal, bool repsOnly, int? upper = null)
    {
        if (mode != ProgressionModes.Normal || repsOnly || goal is not { } target || source.IsRepRangeTransition ||
            upper is not null && source.LaterReserve is not null) return false;
        if (ProgressionEvidence.Reserve(source) is not { } logged) return false;
        var surplus = upper is { } top && source.Reps is { } reps && reps > top ? reps - top : 0;
        var reserve = logged + surplus;
        var own = ProgressionEvidence.Reserve(source.TargetRir, source.TargetRpe) ?? target;
        return reserve >= target + ExtraReserve && reserve >= own + ExtraReserve;
    }

    public static int RepGain(double reserve, double goal)
        => (int)Math.Clamp(Math.Floor(reserve - goal), 1, MaxExtraReps);

    /// The load the logged reps and reserve predict for the bottom of the range at the target effort,
    /// never more than ten percent or two equipment steps above the current load.
    public static double? Load(SetExposure source, double load, double goal, int lower, LoadOptions loads)
    {
        if (ProgressionEvidence.Capacity(source, load) is not { } capacity) return null;
        var cap = Math.Min(load * MaxJump, loads.Next(loads.Next(load)));
        return loads.AtMost(Math.Min(capacity / (30 + lower + goal), cap));
    }

    /// How many sessions without a rep gain count as a stall. A set that reached the top of its range a
    /// rep in reserve short of its target is one rep from its step, and trading that rep back and forth
    /// (10 at 1 RIR, then 9 at 2) is the app's own advice, so it gets twice as long.
    public static int SessionsToPlateau(IReadOnlyList<SetExposure> history, int upper, double? goal)
        => history.Take(PlateauSessions).Any(exposure => exposure.Reps >= upper && ProgressionEvidence.Reserve(exposure) >= goal - 1)
            ? PlateauSessions * 2 : PlateauSessions;

    /// That many exposures at one load with no rep gain, all worked at or beyond the target effort.
    public static bool Plateaued(IReadOnlyList<SetExposure> history, double? load, double? goal, Func<SetExposure, double?> selector,
        int sessions = PlateauSessions)
    {
        if (goal is not { } target || history.Count < sessions) return false;
        var recent = history.Take(sessions).ToList();
        if (recent.Any(exposure => exposure.Reps is null || exposure.IsRepRangeTransition ||
                !ProgressionEvidence.SameLoad(load, selector(exposure)) ||
                ProgressionEvidence.Reserve(exposure) is not { } reserve || reserve > target)) return false;
        return recent.Take(sessions - 1).Max(exposure => exposure.Reps!.Value) <= recent[^1].Reps!.Value;
    }

    /// The reps at the current load that would make the next step land on its own target
    /// (Epley with reps in reserve, as RepsAt), when that is within a bounded overshoot of the
    /// range's top: up to half the range again, at least two reps. Null when the step stays out
    /// of reach that way, so the lifter needs a smaller increment instead.
    public static int? RepsToReach(SetExposure source, double load, double next, int aim, double? goal, int upper)
    {
        var limit = upper + Math.Max(2, (int)Math.Ceiling(upper * .5));
        for (var reps = Math.Max(source.Reps ?? upper, upper) + 1; reps <= limit; reps++)
            if (ProgressionEvidence.RepsAt(source with { Reps = reps }, load, next, goal) >= aim) return reps;
        return null;
    }

    public static double ResetLoad(double load, LoadOptions loads)
    {
        var reduced = loads.AtMost(load * PlateauReset);
        return reduced < load ? reduced : loads.Previous(load);
    }
}
