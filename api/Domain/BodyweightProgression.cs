namespace Workout.Api.Domain;

/// Converts a frozen total-resistance target into the load the lifter enters today. Plain
/// bodyweight has no adjustable load, so a changed reference weight changes the rep estimate.
public static class BodyweightProgression
{
    public static SetProgressionSuggestion Suggest(SetPrescription prescription, IReadOnlyList<SetExposure> history,
        string mode, double step, long? revision, string resistanceMode, double? reference,
        IReadOnlyList<double>? availableLoads = null, DateTime? now = null, DateTime? lastTrained = null)
    {
        history = history.Where(exposure => exposure.ResistanceMode is
            ResistanceModes.Bodyweight or ResistanceModes.Added or ResistanceModes.Assistance).ToList();
        // Measured before the technique filter: partials or myo-reps in the slot are not time away.
        lastTrained ??= ProgressionLayoff.Newest(history);
        var goal = ProgressionEvidence.Reserve(prescription.Rir, prescription.TargetRpe);
        var open = Progression.HasOpenReps(prescription.RepsText) || prescription.RepMin is null;
        var min = open ? null : prescription.RepMin;
        var max = open ? null : prescription.RepMax ?? min;
        history = ProgressionHistory.Prepare(history.Where(x => x.Technique == SetTechniques.Of(prescription)).ToList(), min, max, goal);
        // Without a total to compare (no usable weigh-in today, or none frozen with the last session)
        // the set still progresses on what was entered: the reps follow the policy and the added or
        // assistance weight is repeated as logged, never re-estimated against an unknown bodyweight.
        if (reference is not > 0 || history.FirstOrDefault() is { SystemLoadKg: null })
            return WithoutTotal(prescription, history, mode, revision, resistanceMode, reference, max, now, lastTrained);

        var weight = reference.Value;
        // Bodyweight alone (no added weight, or no help) is always on hand, whatever the weight list
        // names, as it is on an increment: without it a list starting at +5 kg could never ease a
        // weighted dip back to bodyweight, nor an assisted pull-up progress off the last plate.
        availableLoads = availableLoads is { Count: > 0 } listed ? listed.Append(0).Distinct().Order().ToList() : availableLoads;
        var loads = resistanceMode switch
        {
            ResistanceModes.Added => new LoadOptions(step, weight, weight, weight + 1000,
                availableLoads?.Select(load => weight + load).ToList()),
            ResistanceModes.Assistance => new LoadOptions(step, weight, 0, weight,
                availableLoads?.Select(load => Math.Max(0, weight - load)).Distinct().Order().ToList()),
            _ => new LoadOptions(0)
        };
        // Keep consecutive sets at the same entered load for positive progression. The policy
        // still uses frozen total resistance to estimate targets and distinguish hard exposures.
        static bool SameEnteredLoad(SetExposure first, SetExposure second) =>
            first.ResistanceMode == second.ResistanceMode &&
            ProgressionEvidence.SameLoad(first.LoadKg, second.LoadKg);
        var newest = history.FirstOrDefault();
        var comparable = newest is null ? [] : history.TakeWhile(exposure =>
            exposure.SystemLoadKg is not null && SameEnteredLoad(newest, exposure)).ToList();
        var suggestion = PrescriptionProgression.Suggest(prescription, comparable, mode, loads, revision,
            resistanceMode, exposure => exposure.SystemLoadKg, now, lastTrained, SameEnteredLoad);
        var input = resistanceMode switch
        {
            ResistanceModes.Added when suggestion.SuggestedLoadKg is { } total =>
                PhysicalInput(Math.Max(0, total - weight), step, availableLoads, assistance: false),
            ResistanceModes.Assistance when suggestion.SuggestedLoadKg is { } total =>
                PhysicalInput(Math.Max(0, weight - total), step, availableLoads, assistance: true),
            _ => (double?)null
        };
        // Conservative rounding to the equipment step can make the entered load easier than what the
        // lifter already used, even when that load still meets today's target at today's
        // bodyweight: +4 kg x 8 at 2 RIR became +2.5 kg x 6 at 3 RIR after a small weigh-in
        // gain, because holding total resistance left +3 kg and the step floored it to +2.5. An
        // assisted movement has the mirror case: a heavier weigh-in rounds the help up past what
        // was used. A load already demonstrated is physically available whatever the step says,
        // so keep it when the capacity estimate says it still reaches the prescription minimum.
        var (keptPrevious, keptReps) = KeepDemonstratedInput(comparable.FirstOrDefault(), input, suggestion, resistanceMode,
            weight, min, max, goal, availableLoads);
        if (keptPrevious) input = comparable[0].LoadKg;
        var system = resistanceMode switch
        {
            ResistanceModes.Bodyweight => weight,
            ResistanceModes.Added when input is { } added => weight + added,
            ResistanceModes.Assistance when input is { } assistance => Math.Max(0, weight - assistance),
            _ => (double?)null
        };

        var source = comparable.FirstOrDefault();
        var changed = system is { } actual && source?.SystemLoadKg is { } previous &&
            !ProgressionEvidence.SameLoad(actual, previous);
        // The policy's target (one more rep, a hold after a hard set, a deload) is moved by what the
        // bodyweight change is worth in reps, never replaced by a re-estimate of the last set's reps.
        if (resistanceMode == ResistanceModes.Bodyweight && changed &&
            RepsForWeightChange(source!, weight, goal) is { } shift)
        {
            var reps = Math.Clamp(suggestion.SuggestedReps + shift, min ?? 1, max ?? 1000);
            if (ProgressionLayoff.Days(lastTrained, now) is >= ProgressionLayoff.HoldDays)
                reps = Math.Min(reps, suggestion.SuggestedReps);
            if (reps != suggestion.SuggestedReps)
                return suggestion with { SuggestedLoadKg = null, SuggestedSystemLoadKg = weight,
                    SuggestedReps = reps, IsBodyweightAdjustment = true, IsRepRangeTransition = false,
                    Reason = $"Nutrition bodyweight changed: aim for {reps} reps at today's bodyweight. This is an estimate; log actual effort." };
        }
        var previousReference = source?.ResistanceMode switch
        {
            ResistanceModes.Bodyweight => source.SystemLoadKg,
            ResistanceModes.Added when source.LoadKg is { } added => source.SystemLoadKg - added,
            ResistanceModes.Assistance when source.LoadKg is { } assistance => source.SystemLoadKg + assistance,
            _ => null
        };
        var adjusted = input is not null && previousReference is { } oldReference && !ProgressionEvidence.SameLoad(weight, oldReference);
        var equipmentAdjustment = input is not null && system is { } physical && suggestion.SuggestedLoadKg is { } target &&
            !ProgressionEvidence.SameLoad(physical, target);
        var reason = adjusted
            ? "Bodyweight adjustment: the entered load accounts for your current Nutrition bodyweight. " + suggestion.Reason
            : source is null && resistanceMode == ResistanceModes.Bodyweight
                ? "No comparable set found at your Nutrition bodyweight. Log actual reps and effort." : suggestion.Reason;
        if (keptPrevious)
            reason += resistanceMode == ResistanceModes.Added
                ? " Kept your last added weight: it still meets the target at today's bodyweight."
                : " Kept your last assistance: it still meets the target at today's bodyweight.";
        return suggestion with { SuggestedLoadKg = input, SuggestedSystemLoadKg = system,
            SuggestedReps = keptReps ?? suggestion.SuggestedReps,
            PreviousLoadKg = source?.ResistanceMode == resistanceMode ? source.LoadKg : null,
            PreviousSystemLoadKg = source?.SystemLoadKg,
            IsBodyweightAdjustment = adjusted,
            Reason = reason + (equipmentAdjustment && !keptPrevious
                ? " Adjusted to an available equipment weight; total resistance differs from the estimate. Log actual effort." : "") };
    }

    /// Whether the entered load the lifter used last time should stand in for a rounded suggestion
    /// that is easier than it (less added weight, or more assistance), with the reps it allows.
    private static (bool Kept, int? Reps) KeepDemonstratedInput(SetExposure? source, double? input,
        SetProgressionSuggestion suggestion, string resistanceMode, double weight, int? min, int? max, double? goal,
        IReadOnlyList<double>? availableLoads)
    {
        if (resistanceMode is not (ResistanceModes.Added or ResistanceModes.Assistance) || input is not { } rounded ||
            min is not { } minimum || source is not { LoadKg: { } previous, SystemLoadKg: { } previousSystem } ||
            source.ResistanceMode != resistanceMode)
            return (false, null);
        var easier = resistanceMode == ResistanceModes.Added
            ? previous > rounded + ProgressionEvidence.LoadToleranceKg
            : previous < rounded - ProgressionEvidence.LoadToleranceKg;
        // Only when the policy itself held or raised total resistance: a deload, plateau reset,
        // layoff decay or lighter retarget asked for less on purpose and stands.
        if (!easier || suggestion.SuggestedLoadKg is not { } policyTotal ||
            policyTotal < previousSystem - ProgressionEvidence.LoadToleranceKg)
            return (false, null);
        // An explicit equipment list is the lifter's word on what can be loaded.
        if (availableLoads is { Count: > 0 } && !availableLoads.Any(load => ProgressionEvidence.SameLoad(load, previous)))
            return (false, null);
        var total = resistanceMode == ResistanceModes.Added ? weight + previous : Math.Max(0, weight - previous);
        if (ProgressionEvidence.RepsAt(source, previousSystem, total, goal) is not { } predicted || predicted < minimum ||
            ProgressionEvidence.Capacity(source, previousSystem, ProgressionEvidence.AssumedReserve(source, goal)) is not { } capacity)
            return (false, null);
        // The policy's reps were set for its own total; the kept load moves them by the whole reps the
        // difference is worth, as a bodyweight change moves plain bodyweight reps, never by sub-rep drift.
        var shift = capacity / total - capacity / policyTotal;
        var reps = suggestion.SuggestedReps + (Math.Abs(shift) < 1 ? 0 : (int)Math.Floor(shift));
        return (true, Math.Clamp(Math.Min(reps, Math.Max(predicted, suggestion.SuggestedReps)), minimum, Math.Max(minimum, max ?? reps)));
    }

    private static SetProgressionSuggestion WithoutTotal(SetPrescription prescription, IReadOnlyList<SetExposure> history,
        string mode, long? revision, string resistanceMode, double? reference, int? max, DateTime? now, DateTime? lastTrained)
    {
        var entered = resistanceMode is ResistanceModes.Added or ResistanceModes.Assistance;
        var same = history.Where(exposure => exposure.ResistanceMode == resistanceMode).ToList();
        // Reps only compare at the same entered weight; plain bodyweight has none to differ.
        var suggestion = Progression.Suggest(prescription, same, mode, new LoadOptions(0), revision, ResistanceModes.RepsOnly,
            entered ? exposure => exposure.LoadKg : _ => null, now, lastTrained);
        var source = same.FirstOrDefault(exposure => exposure.SessionId == suggestion.SourceSessionId);
        var input = entered ? source?.LoadKg : null;
        var system = reference is > 0 ? resistanceMode switch
        {
            ResistanceModes.Bodyweight => reference,
            ResistanceModes.Added when input is { } added => reference + added,
            ResistanceModes.Assistance when input is { } assistance => Math.Max(0, reference.Value - assistance),
            _ => null
        } : null;
        var top = max is { } upper && source?.Reps >= upper && suggestion.SuggestedReps >= upper;
        var why = reference is > 0
            ? "The last session has no recorded bodyweight, so total resistance can't be compared"
            : "No recent Nutrition bodyweight, so total resistance can't be estimated";
        var reason = source is null ? why + ". Log actual reps and effort."
            : entered && top ? why + (resistanceMode == ResistanceModes.Added
                ? ": top of the range at this added weight. Add weight when these reps feel within the target effort."
                : ": top of the range at this assistance. Take some away when these reps feel within the target effort.")
            : entered ? why + $": keep the same {(resistanceMode == ResistanceModes.Added ? "added weight" : "assistance")}. " + suggestion.Reason
            : why + ". " + suggestion.Reason;
        return suggestion with
        {
            SuggestedLoadKg = input, SuggestedSystemLoadKg = system, ResistanceMode = resistanceMode,
            IsBodyweightAdjustment = false, PreviousLoadKg = input, PreviousSystemLoadKg = source?.SystemLoadKg, Reason = reason
        };
    }

    /// The whole reps a change of bodyweight is worth at the set's effort (Epley with reps in
    /// reserve, as RepsAt). Trend weight drifts a little almost daily, so a change worth less than one
    /// rep is noise and returns null; beyond that the shift is rounded down, so a lighter lifter is
    /// asked only for reps the change fully earns and a heavier one gives up at least what it costs.
    private static int? RepsForWeightChange(SetExposure source, double weight, double? goal)
    {
        if (source.SystemLoadKg is not { } previous || weight <= 0 ||
            ProgressionEvidence.Capacity(source, previous, ProgressionEvidence.AssumedReserve(source, goal)) is not { } capacity)
            return null;
        var shift = capacity / weight - capacity / previous;
        return Math.Abs(shift) < 1 ? null : (int)Math.Floor(shift);
    }

    /// A changed weigh-in can put a held total between equipment steps. Choose the easier
    /// physical input where possible: less added load, or more assistance. Keep the actual
    /// assistance entry even when it exceeds bodyweight and total resistance bottoms out at zero.
    private static double PhysicalInput(double target, double step, IReadOnlyList<double>? available, bool assistance)
    {
        if (available is { Count: > 0 })
            return assistance
                ? available.Where(load => load >= target - 1e-9).DefaultIfEmpty(available.Max()).Min()
                : available.Where(load => load <= target + 1e-9).DefaultIfEmpty(available.Min()).Max();
        if (step <= 0) return Math.Min(1000, target);
        var result = (assistance ? Math.Ceiling((target - 1e-9) / step) : Math.Floor((target + 1e-9) / step)) * step;
        return Math.Max(0, Math.Min(result, Progression.RoundDownToStep(1000, step)));
    }
}
