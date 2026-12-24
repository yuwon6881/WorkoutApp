namespace Workout.Api.Domain;

/// What later straight sets of a row prove about an earlier one. They are done on top of its fatigue,
/// so whatever they managed the earlier set could have managed too: an effort rated too hard is read
/// from their reps, and a load that was only a feeler moves toward the one they used.
internal static class ProgressionLaterSets
{
    /// Reps in reserve are an estimate. Two reps contradict it; one is enough only to stop a set
    /// logged harder than its target from being cut.
    private const double Contradiction = 2;
    /// A lighter later set still describes the earlier load when it was within a step or two of it.
    private const double ComparableShare = .9;
    /// The most an earlier set is raised toward a heavier later one in a single session.
    private const double MaxRaise = 1.15;

    /// The reserve an earlier straight set must have had, judged by the later ones, or null when they
    /// do not contradict what it logged. Two unrated sets are compared at the effort they were asked for.
    public static double? Reserve(SetExposure earlier, IEnumerable<SetExposure> later)
    {
        if (earlier.Technique is not null || earlier.Reps is not > 0 || earlier.Rir?.Trim() == "5+" ||
            ComparableLoad(earlier) is not { } load || load <= 0)
            return null;

        var target = ProgressionEvidence.Reserve(earlier.TargetRir, earlier.TargetRpe);
        var logged = ProgressionEvidence.Reserve(earlier.Rir, earlier.Rpe);
        // At the top of its range and at its target, the set has earned its own step; a stronger later
        // set must not turn that into evidence that still needs confirming.
        if (earlier.RepMax is { } top && earlier.Reps >= top && (logged is null || logged >= (target ?? 0))) return null;

        double? shown = null;
        foreach (var set in later)
            if (RepsToFailure(earlier, set, load, logged is not null) is { } reps) shown = Math.Max(shown ?? reps, reps);

        var tooHard = logged is not null && logged < target;
        var own = earlier.Reps.Value + (logged ?? target ?? EffortPrefill.DefaultReserve);
        return shown >= own + (tooHard ? 1 : Contradiction) - 1e-9 ? shown - earlier.Reps.Value : null;
    }

    /// The reps to failure a later set shows at the earlier set's load. An unrated set counts only the
    /// reps it completed, unless neither set was rated.
    private static double? RepsToFailure(SetExposure earlier, SetExposure later, double load, bool earlierRated)
    {
        if (later.Technique is not null || later.ResistanceMode != earlier.ResistanceMode || later.Reps is not > 0 ||
            ComparableLoad(later) is not { } laterLoad)
            return null;
        var logged = ProgressionEvidence.Reserve(later.Rir, later.Rpe);
        if (ProgressionEvidence.SameLoad(load, laterLoad))
            return later.Reps.Value + (logged ?? (earlierRated ? 0
                : ProgressionEvidence.Reserve(later.TargetRir, later.TargetRpe) ?? EffortPrefill.DefaultReserve));
        if (laterLoad > load || laterLoad < load * ComparableShare || !earlierRated || logged is null || !SamePrescription(earlier, later))
            return null;
        return ProgressionEvidence.Capacity(later, laterLoad) is { } capacity ? capacity / load - 30 : null;
    }

    /// The heaviest later set prescribed like this one that lifted more at its target effort, with
    /// strictly higher capacity: the earlier load was underestimated. Intentional pyramids have
    /// different prescriptions and are left untouched.
    public static SetExposure? Stronger(SetExposure earlier, IEnumerable<SetExposure> later)
    {
        var earlierLoad = ComparableLoad(earlier);
        if (earlier.ResistanceMode is not (ResistanceModes.External or ResistanceModes.Added or ResistanceModes.Assistance) ||
            earlier.Reps is not > 0 || earlierLoad is not > 0)
            return null;

        var earlierCapacity = ProgressionEvidence.Capacity(earlier, earlierLoad, ProgressionEvidence.AssumedReserve(earlier, null));
        return later.Where(set => set.Technique == earlier.Technique && set.ResistanceMode == earlier.ResistanceMode &&
                set.Reps is > 0 && SamePrescription(earlier, set) && MetTarget(earlier, set) &&
                ComparableLoad(set) > earlierLoad + ProgressionEvidence.LoadToleranceKg)
            .Select(set => (Set: set, Load: ComparableLoad(set)!.Value,
                Capacity: ProgressionEvidence.Capacity(set, ComparableLoad(set), ProgressionEvidence.AssumedReserve(set, null))))
            .Where(set => earlierCapacity is { } own && set.Capacity is { } other ? other > own + 1e-6 : set.Set.Reps >= earlier.Reps)
            .OrderByDescending(set => set.Load).ThenByDescending(set => set.Capacity ?? 0).ThenByDescending(set => set.Set.Reps)
            .Select(set => set.Set).FirstOrDefault();
    }

    private static bool MetTarget(SetExposure earlier, SetExposure later)
    {
        var target = ProgressionEvidence.Reserve(later.TargetRir, later.TargetRpe) ?? EffortPrefill.DefaultReserve;
        return ProgressionEvidence.Reserve(later) is { } reserve ? reserve >= target : later.Reps >= earlier.Reps;
    }

    /// Moves a set toward a heavier later one: no heavier than that set, than its own reps support at
    /// the target effort, or than a bounded step from the set's own load. The set keeps its own result
    /// as its reference, and keeps its own suggestion when that already asks for more.
    public static SetProgressionSuggestion Raise(SetProgressionSuggestion own, SetExposure? source,
        Func<SetExposure, double?> selector, int? min, int? max, double? goal, LoadOptions loads)
    {
        if (source?.LaterStronger is not { Reps: { } done } stronger || !loads.Adjustable ||
            own.SuggestedLoadKg is not { } ownLoad || selector(source) is not { } load || selector(stronger) is not { } heavier)
            return own;
        var lower = min ?? done;
        var reserve = ProgressionEvidence.AssumedReserve(stronger, goal);
        var limit = Math.Min(heavier, load * MaxRaise);
        if (ProgressionEvidence.Capacity(stronger, heavier, reserve) is { } capacity)
            limit = Math.Min(limit, capacity / (30 + lower + (goal ?? reserve ?? 0)));
        var raised = loads.AtMost(limit);
        var reps = Math.Clamp(ProgressionEvidence.RepsAt(stronger, heavier, raised, goal) ?? lower, lower, Math.Max(lower, max ?? done));
        var same = ProgressionEvidence.SameLoad(raised, ownLoad);
        if (raised <= 0 || !same && raised < ownLoad || same && reps <= own.SuggestedReps) return own;
        return own with
        {
            SuggestedLoadKg = raised,
            SuggestedSystemLoadKg = own.SuggestedSystemLoadKg is null ? null : raised,
            SuggestedReps = reps,
            IsRepRangeTransition = false,
            RaisedByLaterSet = true,
            Reason = $"A later set was heavier at the target effort last time, so this one starts closer to it: aim for {reps} reps."
        };
    }

    private static bool SamePrescription(SetExposure left, SetExposure right)
    {
        if (left.HasPrescription != right.HasPrescription) return false;
        if (!left.HasPrescription) return true;
        return left.RepMin == right.RepMin && left.RepMax == right.RepMax &&
            ProgressionEvidence.Reserve(left.TargetRir, left.TargetRpe) == ProgressionEvidence.Reserve(right.TargetRir, right.TargetRpe);
    }

    private static double? ComparableLoad(SetExposure set) => set.ResistanceMode switch
    {
        ResistanceModes.External => set.LoadKg,
        ResistanceModes.Bodyweight or ResistanceModes.Added or ResistanceModes.Assistance => set.SystemLoadKg,
        _ => null
    };
}
