namespace Workout.Api.Domain;

/// Progression for a custom exercise logged as a plain (external) load whose name marks it as
/// assisted ("assist", "assisted", "assistance"). The entered number is help taken off the lift,
/// so less help is harder: stepping up reduces help (never below 0), stepping down adds help, and
/// no 1RM estimate or capacity formula is ever used. Full-bodyweight assisted exercises continue
/// to use BodyweightProgression.
public static class AssistedExternalProgression
{
    public static SetProgressionSuggestion Suggest(
        SetPrescription prescription,
        IReadOnlyList<SetExposure> history,
        string progressionMode,
        LoadOptions loads,
        long? revision,
        string resistanceMode,
        DateTime? now = null,
        DateTime? lastTrained = null)
    {
        var mode = ProgressionModes.All.Contains(progressionMode) ? progressionMode : ProgressionModes.Normal;
        var open = Progression.HasOpenReps(prescription.RepsText) || prescription.RepMin is null;
        var min = open ? (int?)null : prescription.RepMin;
        var max = open ? (int?)null : prescription.RepMax ?? min;
        var goal = ProgressionEvidence.Reserve(prescription.Rir, prescription.TargetRpe);
        var technique = SetTechniques.Of(prescription);
        var away = ProgressionLayoff.Days(lastTrained ?? ProgressionLayoff.Newest(history), now);

        // Zero assistance (unassisted) is always reachable on a weight list so help can step all the way off.
        var available = loads.AvailableLoadsKg is { Count: > 0 } listed
            ? listed.Append(0).Distinct().Order().ToList()
            : loads.AvailableLoadsKg;
        var helpLoads = new LoadOptions(loads.StepKg, loads.OriginKg, 0, loads.MaximumKg, available);

        if (!PercentageLoad.IsRelative(prescription) && PercentageLoad.Parse(prescription.LoadText) is not null)
            return new SetProgressionSuggestion(null, min ?? 0,
                "Percentage of 1RM is not used for assisted exercises. Enter the assistance you use and log actual reps.",
                null, null, mode, revision, false, null, resistanceMode, false);

        var comparable = ProgressionHistory.Prepare(
            history.Where(exposure => exposure.Technique == technique && exposure.Reps is not null
                && exposure.LoadKg is not null && exposure.ResistanceMode == resistanceMode).ToList(),
            min, max, goal, loadIsHelp: true);
        var source = comparable.FirstOrDefault();
        var currentHelp = source?.LoadKg;

        SetProgressionSuggestion Result(double? help, int reps, string reason)
            => new(help, reps, reason,
                source?.SessionId == Guid.Empty ? null : source?.SessionId,
                source?.CompletedAt == DateTime.MinValue ? null : source?.CompletedAt,
                mode, revision, false, null, resistanceMode, false,
                PreviousLoadKg: currentHelp, PreviousReps: source?.Reps,
                PreviousRir: source?.Rir, PreviousRpe: source?.Rpe);

        if (source?.Reps is not { } actual || currentHelp is not { } help)
            return Result(null, min ?? 0,
                "No comparable completed set found for this target. Enter the assistance you use and log actual reps.");

        var reserve = ProgressionEvidence.Reserve(source);
        var lower = min ?? actual;
        var upper = max ?? actual;
        var repeatReps = Math.Clamp(actual, lower, upper);

        if (away is >= ProgressionLayoff.HoldDays)
        {
            if (away < ProgressionLayoff.ReduceDays)
                return Result(help, Math.Min(actual, upper),
                    $"Back after {away} days away: keep the same assistance before reducing it.");
            var eased = helpLoads.Adjustable ? helpLoads.Next(help) : help;
            return Result(eased, lower, eased > help
                ? $"Back after {away} days away: add one step of assistance to ease back in."
                : $"Back after {away} days away: keep the same assistance and aim for the bottom of the range.");
        }

        var changed = ProgressionEvidence.Changed(source, min, max, goal);
        if (changed)
            return Result(help, repeatReps, "Prescription changed: keep the same assistance and adjust from actual effort.");

        var fatigue = ProgressionFatigue.Read(comparable, min, goal, exposure => exposure.LoadKg);
        if (fatigue.Excused.Contains(source))
        {
            var freshReps = fatigue.Fresh?.Reps is { } best && ProgressionEvidence.SameLoad(help, fatigue.Fresh.LoadKg)
                ? Math.Clamp(best, lower, upper) : repeatReps;
            return Result(help, freshReps,
                $"Earlier sets showed carried-over fatigue. Keep the same assistance for {freshReps} reps.");
        }

        var hard = ProgressionEvidence.Hard(source, lower, goal);
        var hardStreak = ProgressionEvidence.Streak(comparable, exposure =>
            ProgressionEvidence.SameLoad(help, exposure.LoadKg)
            && !ProgressionEvidence.Changed(exposure, min, max, goal)
            && !fatigue.Excused.Contains(exposure)
            && ProgressionEvidence.FellShort(exposure, lower, goal));
        if (hard)
        {
            if (hardStreak >= 2 && helpLoads.Adjustable)
            {
                var easier = helpLoads.Next(help);
                if (easier > help)
                    return Result(easier, lower, "Add one equipment step of assistance after two hard exposures.");
            }
            return Result(help, repeatReps, "Keep the same assistance after a hard exposure; match the intended effort before reducing it.");
        }

        if (open)
            return Result(help, actual, "No rep target: keep the same assistance and log actual reps.");

        var required = ProgressionModes.QualifiedExposures(mode);
        if (reserve is null || source.LaterReserve is not null) required = Math.Max(2, required);

        if (actual < upper)
        {
            var preserving = mode == ProgressionModes.Preservation;
            var easier = goal is { } aim && reserve >= aim + 1;
            if (preserving && !easier && ProgressionEvidence.Streak(comparable, exposure =>
                    exposure.Reps >= actual && ProgressionEvidence.SameLoad(help, exposure.LoadKg)
                    && !ProgressionEvidence.Changed(exposure, min, max, goal)
                    && ProgressionEvidence.MeetsEffort(exposure, goal)) < 2)
                return Result(help, repeatReps,
                    $"Calorie deficit: repeat {repeatReps} reps at this assistance once more, then add a rep.");

            var gain = mode == ProgressionModes.Normal && goal is { } target && reserve is { } logged && logged >= target + 2
                ? ProgressionCalibration.RepGain(logged, target) : 1;
            var nextReps = Math.Min(upper, actual + gain);
            return Result(help, nextReps, $"Same assistance, aim for {nextReps} reps.");
        }

        var qualified = ProgressionEvidence.Streak(comparable, exposure =>
            exposure.Reps >= upper && ProgressionEvidence.SameLoad(help, exposure.LoadKg)
            && !ProgressionEvidence.Changed(exposure, min, max, goal)
            && (reserve is null ? ProgressionEvidence.Reserve(exposure) is null : ProgressionEvidence.MeetsEffort(exposure, goal)));
        if (qualified < required)
            return Result(help, upper,
                $"Top of the range reached. Earn {required - qualified} more qualified exposure{(required - qualified == 1 ? "" : "s")} before reducing assistance.");

        if (!helpLoads.Adjustable || help <= 0)
            return Result(help, Math.Max(upper, actual),
                "Top of the range with no further assistance to remove. Keep building reps.");

        var lessHelp = Math.Max(0, helpLoads.Previous(help));
        if (lessHelp < help)
            return Result(lessHelp, lower,
                $"Reduce assistance one equipment step after {required} qualified exposure{(required == 1 ? "" : "s")}. Aim for the bottom of the range.");

        return Result(help, Math.Max(upper, actual),
            "Top of the range at the lowest available assistance. Keep building reps.");
    }
}
