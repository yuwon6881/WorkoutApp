using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Workout.Api.Domain;

/// One working set as it was actually performed. A null field is genuinely unknown and never
/// stands in for zero.
public record PreviousSet(double? WeightKg, int? Reps, double? Rpe, string? Rir = null);

/// A historical exposure for one working-set ordinal. The list supplied to the policy is newest
/// first, bounded to thirty completed sessions, with each session's prescription and effort.
public sealed record SetExposure(
    Guid SessionId,
    DateTime CompletedAt,
    double? LoadKg,
    int? Reps,
    double? Rpe,
    double? SystemLoadKg = null,
    string ResistanceMode = ResistanceModes.External,
    string? Rir = null,
    int? RepMin = null,
    int? RepMax = null,
    double? TargetRpe = null,
    string? TargetRir = null,
    bool IsRepRangeTransition = false,
    bool HasPrescription = false,
    /// The technique the set was prescribed with (see SetTechniques); null for a straight set.
    string? Technique = null,
    /// How far the earlier working sets of the same exercise in that session went past their target
    /// effort, and the lowest reserve they logged (see ProgressionFatigue). Null when unknown.
    double? PriorOvershoot = null,
    double? PriorReserve = null)
{
    /// The set was done at a gym other than the one being planned for. Read only where that gym has
    /// nothing to start from, since the same machine differs from one gym to the next.
    public bool OtherGym { get; init; }
    /// The session exercise row the set belongs to, telling apart two rows of one movement in a session.
    public Guid? SessionExerciseId { get; init; }
    /// The reserve this set must have had, when later sets of the session contradict the one it logged
    /// (see ProgressionLaterSets). What it logged stays in Rir and Rpe.
    internal double? LaterReserve { get; init; }
    /// A later like-prescribed set in the same session that lifted a strictly heavier load with higher capacity,
    /// showing this earlier set's load was underestimated.
    internal SetExposure? LaterStronger { get; init; }
}

public static class ProgressionModes
{
    public const string Normal = "normal";
    public const string Conservative = "conservative";
    public const string Preservation = "preservation";
    public static readonly string[] All = [Normal, Conservative, Preservation];

    public static int QualifiedExposures(string mode) => mode switch
    {
        Conservative => 2,
        Preservation => 2,
        _ => 1
    };
}

public static class ResistanceModes
{
    public const string External = "external";
    public const string Bodyweight = "bodyweight";
    public const string Added = "added";
    public const string Assistance = "assistance";
    public const string RepsOnly = "reps_only";
    public static readonly string[] All = [External, Bodyweight, Added, Assistance, RepsOnly];
}

/// The immutable suggestion shown when a session starts. It is stored on the planned set rather
/// than recalculated from the current policy when the session is later saved or viewed.
public sealed record SetProgressionSuggestion(
    double? SuggestedLoadKg,
    int SuggestedReps,
    string Reason,
    Guid? SourceSessionId,
    DateTime? SourceDate,
    string ProgressionMode,
    long? NutritionContextRevision,
    bool IsBodyweightAdjustment = false,
    double? SuggestedSystemLoadKg = null,
    string ResistanceMode = ResistanceModes.External,
    bool IsRepRangeTransition = false,
    // The load and reps of the exposure the suggestion was built from, so the logger can say
    // whether it adds weight, adds reps, repeats or eases off. Absent for a first session and for
    // suggestions stored before these fields existed.
    double? PreviousLoadKg = null,
    int? PreviousReps = null,
    // A set printed as a %1RM band carries the weight at each end and in the middle, so the logger
    // can let the lifter train at the end of the band they choose. Absent for anything else.
    PercentBandLoads? PercentBand = null,
    // The frozen total resistance from that exposure, separate from the weight the lifter entered.
    double? PreviousSystemLoadKg = null,
    string? PreviousRir = null, double? PreviousRpe = null,
    // The set has nothing to start from at this gym, so it starts from another one's. Sets logged
    // here today are better evidence than this. Left out of the JSON unless true.
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool FromOtherGym = false)
{
    /// The load came from a heavier later set rather than from this set's own progress. Used only while
    /// a row is planned; it is not stored with the suggestion.
    internal bool RaisedByLaterSet { get; init; }
}

public sealed record PercentBandLoads(double LowerKg, double MiddleKg, double UpperKg);

/// The old exercise estimate is retained for historical exports and strength charts. It is not
/// used to make a set suggestion: adaptive progression is keyed by exercise and working ordinal.
public record ProgressionState(double TrendE1rmKg, double LastE1rmKg, int Stalls);

/// Compatibility DTO for clients that still render the old exercise-level summary. New clients
/// should read SetProgressionSuggestion from each logged set.
public record ProgressionPlan(double DeltaKg, int TargetReps, string Reason, double? SuggestedTopKg);

/// Pure progression policy. Programs prescribe reps and effort; this policy decides only an
/// uncompleted default load/repetition pair from the matching set's recent history.
public static class Progression
{
    private static readonly Regex OpenReps = new(@"\b(?:amrap|max(?:imum)?\s+reps?|to\s+failure|failure)\b", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    /// A set printed as "AMRAP" with no count. Its stored bounds are only the one-rep placeholder a
    /// set must carry, so it has no rep target to suggest or prefill: the lifter logs what they get.
    public static bool HasOpenReps(string? repsText)
        => !string.IsNullOrWhiteSpace(repsText) && OpenReps.IsMatch(repsText) && !repsText.Any(char.IsDigit);

    public static SetProgressionSuggestion ForPrescription(SetPrescription prescription, SetProgressionSuggestion suggestion)
        => HasOpenReps(prescription.RepsText) ? suggestion with { Reason = "As many reps as possible: log the reps you get. " + suggestion.Reason }
            : prescription.RepMin is null ? suggestion with { Reason = "No rep target is set: log the reps you do. " + suggestion.Reason }
            : suggestion;

    /// Neither an open set nor one with no rep target is prefilled with a count it never asked for.
    public static int? PrefillReps(SetPrescription prescription, SetProgressionSuggestion suggestion)
        => HasOpenReps(prescription.RepsText) || prescription.RepMin is null ? null : suggestion.SuggestedReps;

    public const double DefaultStepKg = 2.5;
    public const double DefaultStepLb = 5.0;
    public static double DefaultStep(string unit = WeightUnits.Kg) => unit == WeightUnits.Lb ? DefaultStepLb / UnitStepConversion.PoundsPerKg : DefaultStepKg;
    public const int MaxEstimatedReps = 12;
    public const double MinEstimatedRpe = 6;

    private const double DeloadFactor = 0.925;

    /// Epley extended with reps in reserve. Returns null when the set cannot honestly support an
    /// estimate rather than inventing one.
    public static double? E1rm(double? weightKg, int? reps, double? rpe)
    {
        if (weightKg is not { } weight || reps is not { } count || rpe is not { } effort) return null;
        if (weight <= 0 || count <= 0 || effort < MinEstimatedRpe) return null;
        var total = count + (10 - effort);
        if (total > MaxEstimatedReps) return null;
        if (count == 1 && effort == 10) return weight;
        return weight * (1 + total / 30);
    }

    public static double? E1rm(PreviousSet set) => E1rm(set.WeightKg, set.Reps, set.Rpe);

    /// Estimates 1RM using the scientific Epley formula with optional RIR adjustment.
    /// When effort (RPE >= 6) is known, reps are adjusted to failure (reps + (10 - RPE)).
    /// When RPE is absent, the completed reps are taken as performed.
    /// Caps at 12 effective reps where the Epley relationship is valid.
    public static double? Estimate1Rm(double? weightKg, int? reps, double? rpe = null, string? rir = null)
    {
        // A reserve past what the estimate reads (5+, or a logged count above 4) is a lower bound,
        // not an unrated set: reading it as reps performed to failure would understate it.
        if (rpe is null && LoggedReserve(null, rir) > MaxEstimatedReserve) return null;
        rpe ??= RpeFromRir(rir);
        if (weightKg is not { } weight || reps is not { } count) return null;
        if (weight <= 0 || count <= 0) return null;
        double total;
        if (rpe is { } effort)
        {
            if (effort < MinEstimatedRpe) return null;
            total = count + (10 - effort);
        }
        else
        {
            total = count;
        }
        if (total > MaxEstimatedReps) return null;
        // A single taken at face value (to failure, or unrated) is the max itself.
        if (count == 1 && (rpe is null || rpe == 10)) return weight;
        return weight * (1 + total / 30.0);
    }

    /// The estimate a personal record is judged by: a floor the set has certainly earned, so a set
    /// further from failure never scores below the same set closer to it. Past the effective-rep
    /// cap the honest estimate is unknown, so effective reps clamp at the cap: 60 kg x 10 at 3 RIR
    /// (13) counts at the same floor as at 2 RIR (12), and the first such set is the record. A
    /// reserve past what the estimate reads (5+ RIR, a count above 4, an RPE under 6) is credited
    /// as the most it reads, 4, never as nothing: otherwise 60 kg x 10 at 5+ RIR could not be a
    /// record where the same set at 4 RIR is. Trend estimates keep using Estimate1Rm, which stays
    /// null in both cases. Exercise records read this floor too (ExerciseSessionSummaryBuilder), so
    /// a record badge and the exercise's records never disagree.
    public static double? PrEstimate1Rm(double? weightKg, int? reps, double? rpe = null, string? rir = null)
    {
        if (weightKg is not { } weight || reps is not { } count) return null;
        if (weight <= 0 || count <= 0) return null;
        var reserve = LoggedReserve(rpe, rir);
        // A single taken at face value (to failure, or unrated) is the max itself.
        if (count == 1 && reserve is null or 0) return weight;
        var total = count + Math.Min(reserve ?? 0, MaxEstimatedReserve);
        return weight * (1 + Math.Min(total, MaxEstimatedReps) / 30.0);
    }

    /// A strength record must beat the last one by more than this. One weight can be stored a fraction
    /// of a gram apart (ProgressionEvidence.LoadToleranceKg), which an estimate scales up by at most
    /// 1.4, while the smallest real gain, one rep with a 1 kg dumbbell, is worth over 0.03 kg.
    public const double RecordToleranceKg = .01;

    /// The most reserve an estimate reads: the reserve at the lowest RPE it accepts.
    private const double MaxEstimatedReserve = 10 - MinEstimatedRpe;

    /// The reserve a logged effort states: 10 - RPE when rated, else the logged RIR (5+ read as its
    /// bound, 5), rounded as RpeFromRir rounds it. Null for an unrated set.
    private static double? LoggedReserve(double? rpe, string? rir)
    {
        if (rpe is { } effort) return Math.Max(0, 10 - effort);
        var text = rir?.Trim();
        if (text == "5+") return 5;
        return double.TryParse(text, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var value)
            && value >= 0 ? Math.Round(value, MidpointRounding.AwayFromZero) : null;
    }

    /// Round to the nearest available step for legacy displays.
    public static double RoundToStep(double value, double stepKg)
        => stepKg <= 0 ? value : Math.Round(value / stepKg, MidpointRounding.AwayFromZero) * stepKg;

    /// A deload and a compensation target must never invent an equipment size above the value
    /// requested. This is intentionally different from RoundToStep, which rounds to nearest.
    public static double RoundDownToStep(double value, double stepKg)
    {
        if (stepKg <= 0) return value;
        return Math.Floor((value + 1e-9) / stepKg) * stepKg;
    }

    public static double StepForEquipment(string? equipment, string unit = WeightUnits.Kg)
    {
        var eq = (equipment ?? "").Trim().ToLowerInvariant();
        if (eq is "bodyweight" or "band") return 0;
        if (unit == WeightUnits.Lb)
        {
            return eq switch
            {
                "medicine ball" => 2.0 / UnitStepConversion.PoundsPerKg,
                _ => DefaultStepLb / UnitStepConversion.PoundsPerKg
            };
        }
        return eq switch
        {
            "dumbbell" => 2,
            "kettlebell" => 4,
            "medicine ball" => 1,
            _ => DefaultStepKg
        };
    }

    /// The strongest honest estimate a session produced for one exercise.
    public static double? SessionE1rm(IEnumerable<PreviousSet> sets)
    {
        double? best = null;
        foreach (var set in sets)
            if (Estimate1Rm(set.WeightKg, set.Reps, set.Rpe, set.Rir) is { } estimate && (best is null || estimate > best)) best = estimate;
        return best;
    }

    /// A logged reps-in-reserve count converted to the RPE scale the strength trend uses. Only a
    /// number from 0 to 4 converts: "5+" is a lower bound and cannot support an estimate.
    public static double? RpeFromRir(string? rir)
        => double.TryParse(rir, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var value)
           && value is >= 0 and <= 4 ? 10 - Math.Round(value, MidpointRounding.AwayFromZero) : null;

    public static ProgressionState Advance(ProgressionState? current, double sessionE1rmKg)
    {
        if (current is null) return new ProgressionState(sessionE1rmKg, sessionE1rmKg, 0);
        var trend = .3 * sessionE1rmKg + .7 * current.TrendE1rmKg;
        var stalls = sessionE1rmKg >= current.TrendE1rmKg ? 0 : current.Stalls + 1;
        return new ProgressionState(trend, sessionE1rmKg, stalls);
    }

    public static SetProgressionSuggestion Suggest(
        SetPrescription prescription, IReadOnlyList<SetExposure> history, string mode, LoadOptions loads,
        long? revision = null, string resistanceMode = ResistanceModes.External,
        Func<SetExposure, double?>? selectLoad = null, DateTime? now = null, DateTime? lastTrained = null)
        => PrescriptionProgression.Suggest(prescription, history, mode, loads, revision, resistanceMode, selectLoad, now, lastTrained);

    /// Compatibility entry point for callers with explicit rep bounds.
    public static SetProgressionSuggestion SuggestSet(
        int repMin, int repMax, double? targetRpe, IReadOnlyList<SetExposure> latestExposures,
        string progressionMode, double stepKg, long? nutritionContextRevision = null,
        string resistanceMode = ResistanceModes.External, Func<SetExposure, double?>? suggestedLoad = null)
        => Suggest(new SetPrescription(repMin, repMax, targetRpe, null, null, null, null), latestExposures,
            progressionMode, new LoadOptions(stepKg), nutritionContextRevision, resistanceMode, suggestedLoad);
    /// Kept for the old export/chart contract. It now follows the same one-step policy as the
    /// per-set engine and never performs an easy-session double jump.
    public static ProgressionPlan Next(int repMin, int repMax, double? targetRpe, List<PreviousSet> previous,
        ProgressionState? state, double stepKg)
    {
        var exposures = previous.Select(set => new SetExposure(Guid.Empty, DateTime.MinValue, set.WeightKg, set.Reps, set.Rpe)).ToList();
        var suggestion = SuggestSet(repMin, repMax, targetRpe, exposures, ProgressionModes.Normal, stepKg);
        var last = previous.FirstOrDefault()?.WeightKg;
        var delta = suggestion.SuggestedLoadKg is { } next && last is { } old ? next - old : 0;
        return new ProgressionPlan(delta, suggestion.SuggestedReps, suggestion.Reason, suggestion.SuggestedLoadKg);
    }

}
