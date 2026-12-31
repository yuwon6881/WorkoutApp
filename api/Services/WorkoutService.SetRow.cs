using Workout.Api.Domain;

namespace Workout.Api.Services;

/// How the sets of one exercise row relate: which set follows which, and which may ask for more than
/// the set before it. Starting a workout and swapping an exercise both plan through these.
public sealed partial class WorkoutService
{
    /// A straight set the movement has no history for at its position (a program that grew from
    /// three sets to four) starts where the straight set before it does, when both are prescribed
    /// alike; a differently prescribed set keeps its own first-time suggestion.
    private static SetProgressionSuggestion AddedSet(SetPrescription prescription, SetProgressionSuggestion own,
        SetPrescription? previousPlan, SetProgressionSuggestion? previous)
    {
        if (SetTechniques.Of(prescription) is not null || own.SourceSessionId is not null || own.SourceDate is not null ||
            previousPlan is null || previous is null || previous.SourceSessionId is null && previous.SourceDate is null)
            return own;
        if (!PrescribedAlike(previousPlan, prescription)) return own;
        // It has no exposure of its own, so it claims no change from one.
        return previous with
        {
            Reason = "A set added since last time: start with the load and reps of the set before it.",
            PreviousLoadKg = null, PreviousSystemLoadKg = null, PreviousReps = null, PreviousRir = null, PreviousRpe = null
        };
    }

    private sealed record PlannedSuggestion(SetPrescription Plan, SetProgressionSuggestion Suggestion);
    private sealed record TimedLoad(SetPrescription Plan, string ResistanceMode, double? LoadKg);

    /// Sets are compared only with the earlier set of the same kind: straight with straight, and a
    /// myo-rep, partial or drop set with the one of its own technique before it.
    private static string KindOf(SetPrescription prescription) => SetTechniques.Of(prescription) ?? "";

    /// A set prescribed like the earlier set of its kind in the same row is done after it, on top of
    /// its fatigue, so it never starts heavier than that set. Each set reads its own history, and
    /// sets whose histories disagree (one re-aimed lower, the next progressed) would otherwise ask
    /// for back-off sets that climb. A set that did more than that set in the same session, at its
    /// target effort, has already shown it can and keeps its own progress. Only a load can be capped: assisted movements are left alone,
    /// since more assistance is easier, and loadless sets keep their own reps (a later set aiming
    /// for more reps than a fatigued earlier one is how carried-over fatigue is answered).
    private static SetProgressionSuggestion NoHeavierThanBefore(SetPrescription prescription, SetProgressionSuggestion own,
        IReadOnlyDictionary<string, PlannedSuggestion> previousOfKind, bool loadIsHelp = false)
    {
        if (loadIsHelp || !previousOfKind.TryGetValue(KindOf(prescription), out var earlier)) return own;
        var previous = earlier.Suggestion;
        if (own.ResistanceMode != previous.ResistanceMode || !CappableMode(own.ResistanceMode) ||
            own.SuggestedLoadKg is not { } load || previous.SuggestedLoadKg is not { } before || load < before ||
            !PrescribedAlike(earlier.Plan, prescription))
            return own;
        if (OutdidEarlierSet(prescription, own, previous) && KeepsItsLead(prescription, own, previous) is { } kept) return kept;
        // At the same load, more reps at the same effort is the harder set: a set re-aimed down after
        // last time's overshoot must not be followed by one still asking for last time's reps.
        if (ProgressionEvidence.SameLoad(load, before))
            return own.SuggestedReps <= previous.SuggestedReps ? own : own with
            {
                SuggestedReps = previous.SuggestedReps,
                Reason = "Same prescription and load as the set before it: aim for no more reps than that set, and add reps once it moves up."
            };
        return own with
        {
            SuggestedLoadKg = before,
            SuggestedSystemLoadKg = previous.SuggestedSystemLoadKg,
            SuggestedReps = previous.SuggestedReps,
            Reason = "Same prescription as the set before it: start no heavier than that set, and add load once it moves up."
        };
    }

    /// Whether this set beat the earlier one last time by completed work (more load, or more reps at
    /// the same load) without passing its target effort. A load borrowed from a still later set is
    /// not this set's own showing.
    private static bool OutdidEarlierSet(SetPrescription prescription, SetProgressionSuggestion own, SetProgressionSuggestion previous)
    {
        if (own.RaisedByLaterSet || own.SourceSessionId is null || own.SourceSessionId != previous.SourceSessionId ||
            own is not { PreviousLoadKg: { } load, PreviousReps: { } reps } ||
            previous is not { PreviousLoadKg: { } earlierLoad, PreviousReps: { } earlierReps } ||
            reps < (prescription.RepMin ?? 1))
            return false;
        var target = ProgressionEvidence.Reserve(prescription.Rir, prescription.TargetRpe);
        if (ProgressionEvidence.Reserve(own.PreviousRir, own.PreviousRpe) < target) return false;
        return ProgressionEvidence.SameLoad(load, earlierLoad) ? reps > earlierReps : load > earlierLoad;
    }

    /// What such a set is given. One the lifter ramped up to keeps its own suggestion. One done at the
    /// earlier set's load keeps the reps it did and waits there for that set, so straight sets go up
    /// together. Null when the earlier set now starts heavier than this one ever did.
    private static SetProgressionSuggestion? KeepsItsLead(SetPrescription prescription, SetProgressionSuggestion own,
        SetProgressionSuggestion previous)
    {
        var last = own.PreviousLoadKg!.Value;
        if (!ProgressionEvidence.SameLoad(last, previous.PreviousLoadKg) || own.SuggestedLoadKg <= last + ProgressionEvidence.LoadToleranceKg)
            return own;
        if (previous.SuggestedLoadKg > last + ProgressionEvidence.LoadToleranceKg) return null;
        var reps = Math.Min(own.PreviousReps!.Value, prescription.RepMax ?? prescription.RepMin ?? own.PreviousReps.Value);
        return own with
        {
            SuggestedLoadKg = last,
            SuggestedSystemLoadKg = own.SuggestedSystemLoadKg - own.SuggestedLoadKg + last,
            SuggestedReps = reps,
            Reason = $"Ready for more load: repeat {reps} reps here until the set before it catches up, then go up together."
        };
    }

    /// The timed counterpart: a loaded hold or carry starts no heavier than the like-prescribed
    /// timed set before it in the row.
    private static double? NoHeavierThanBefore(SetPrescription prescription, string resistanceMode, double? load, TimedLoad? previous, bool loadIsHelp = false)
        => !loadIsHelp && previous is { LoadKg: { } before } && load is { } own && own > before && previous.ResistanceMode == resistanceMode &&
           CappableMode(resistanceMode) && PrescribedAlike(previous.Plan, prescription)
            ? before : load;

    private static bool CappableMode(string resistanceMode)
        => resistanceMode is ResistanceModes.External or ResistanceModes.Added;

    /// Two percentages are different prescriptions even at the same reps and effort, so a heavier
    /// percentage is never capped at the lighter one before it.
    private static bool PrescribedAlike(SetPrescription previous, SetPrescription prescription)
        => PercentageLoad.IsRelative(previous) == PercentageLoad.IsRelative(prescription) &&
           PercentageLoad.Parse(previous.LoadText) == PercentageLoad.Parse(prescription.LoadText) &&
           previous.RepMin == prescription.RepMin && previous.RepMax == prescription.RepMax &&
           previous.RepsText == prescription.RepsText &&
           ProgressionEvidence.Reserve(previous.Rir, previous.TargetRpe) == ProgressionEvidence.Reserve(prescription.Rir, prescription.TargetRpe);

    /// An open set (as many reps as possible, or no stated count) done at the straight sets' load last
    /// time goes up or down with them. Its own history has no top of a range to earn a step from, so it
    /// would otherwise stay behind at the old weight. One done at another load keeps its own.
    private static SetProgressionSuggestion FollowStraightLoad(SetPrescription prescription, SetProgressionSuggestion own,
        SetPrescription? straightPlan, SetProgressionSuggestion? straight, bool loadIsHelp = false)
    {
        if (SetTechniques.Of(prescription) is not null || !IsOpen(prescription) || straightPlan is null || IsOpen(straightPlan) ||
            straight is not { SuggestedLoadKg: { } load, PreviousLoadKg: { } straightLast } ||
            own is not { SuggestedLoadKg: { } current, PreviousLoadKg: { } last } || own.ResistanceMode != straight.ResistanceMode ||
            PercentageLoad.IsRelative(prescription) || PercentageLoad.Parse(prescription.LoadText) is not null ||
            PercentageLoad.IsRelative(straightPlan) || PercentageLoad.Parse(straightPlan.LoadText) is not null ||
            own.SourceSessionId is null || own.SourceSessionId != straight.SourceSessionId ||
            !ProgressionEvidence.SameLoad(last, straightLast) || ProgressionEvidence.SameLoad(load, current))
            return own;
        var harder = loadIsHelp ? load < current : load > current;
        return own with
        {
            SuggestedLoadKg = load,
            SuggestedSystemLoadKg = straight.SuggestedSystemLoadKg,
            Reason = harder
                ? "Moves up with the straight sets before it."
                : "Eases off with the straight sets before it."
        };
    }

    private static bool IsOpen(SetPrescription prescription)
        => Progression.HasOpenReps(prescription.RepsText) || prescription.RepMin is null;

    /// A technique set that comes after straight sets in the same exercise (a last-set myo-rep,
    /// partial or drop set) is started with the load those sets just used, so it follows their
    /// progression instead of running its own. Its reps come from the prescription alone: a rep
    /// count inflated by the technique must never read as a reason to add load. Straight sets with
    /// no load to hand on (never done yet) leave the technique set on its own history.
    private static SetProgressionSuggestion FollowStraightSets(SetPrescription prescription,
        SetProgressionSuggestion? straight, SetProgressionSuggestion own)
    {
        if (PercentageLoad.IsRelative(prescription) || PercentageLoad.Parse(prescription.LoadText) is not null ||
            SetTechniques.Of(prescription) is null or SetTechniques.Pause or SetTechniques.Tempo || straight is null || straight.ResistanceMode != own.ResistanceMode)
            return own;
        if (straight.SuggestedLoadKg is null && straight.SuggestedSystemLoadKg is null && own.SuggestedLoadKg is not null)
            return own;
        // The technique's own load at this gym says more than a straight-set load from another one.
        if (straight.FromOtherGym && !own.FromOtherGym && own.SuggestedLoadKg is not null) return own;
        return straight with
        {
            SuggestedReps = prescription.RepMin ?? 0,
            Reason = "Technique set: start with your straight-set load and log the reps you get. It counts toward volume, not strength records or load progression.",
            IsRepRangeTransition = false
        };
    }
}
