namespace Workout.Api.Domain;

/// Time away from an exercise. Strength is largely retained for about three weeks and falls off after
/// that, so a suggestion built on the last session must not assume the lifter is where they left off.
/// Any session of the movement counts as training: partials or myo-reps in the slot are not time away.
internal static class ProgressionLayoff
{
    /// A program that rotates a movement every two weeks, or a missed week, is not detraining: the hold
    /// starts once a full three weeks have passed.
    public const int HoldDays = 22;
    public const int ReduceDays = 28;
    public const int LongDays = 56;
    /// Detraining keeps going well past two months, so a half-year or a multi-year break must not
    /// return at the same load as an eight-week one. The first sessions back then set the new
    /// baseline, because progression reads the newest completed sessions first.
    public const int HalfYearDays = 182;
    public const int YearDays = 365;

    /// Whole days since the newest exposure, or null when the clock or the date is unknown.
    public static int? Days(IReadOnlyList<SetExposure> history, DateTime? now) => Days(Newest(history), now);

    public static int? Days(DateTime? lastTrained, DateTime? now)
        => now is { } current && lastTrained is { } newest ? Math.Max(0, (int)(current - newest).TotalDays) : null;

    /// When the movement was last trained in any form, or null when no exposure carries a date.
    public static DateTime? Newest(IEnumerable<SetExposure> history)
        => history.Where(exposure => exposure.CompletedAt != DateTime.MinValue)
            .Select(exposure => (DateTime?)exposure.CompletedAt).Max();

    public static double Factor(int days) => days switch
    {
        >= YearDays => .6,
        >= HalfYearDays => .7,
        >= LongDays => .8,
        >= ReduceDays => .9,
        _ => 1
    };
}
