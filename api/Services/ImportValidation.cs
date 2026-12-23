using System.Globalization;
using System.Text.RegularExpressions;
using Workout.Api.Domain;

namespace Workout.Api.Services;

internal static partial class ImportValidation
{
    private const string PartialRepReviewCode = "rep_technique_conflict";
    private static readonly Regex RomRepSegment = new(
        @"(?<count>\d{1,3})\s*(?:reps?\s+)?(?:(?:top|bottom)\s+" + ImportRomPrescription.Range + "|" + ImportRomPrescription.EndRange + @"|(?:full|complete)\s+rom)\b",
        RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex CompoundRepTarget = new(@"^\s*\d+(?:\s*[/+]\s*\d+)+\s*$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);
    private static readonly Regex RepTarget = new(@"^\s*(?<min>\d+)(?:\s*(?:[-–]|to)\s*(?<max>\d+))?\s*$",
        RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    public static string CanonicalBlock(string? block)
    {
        var value = Collapse(block);
        if (value.Length == 0) return "";
        var numbered = Regex.Match(value, @"^block\s+(?<number>\d+)$", RegexOptions.IgnoreCase);
        return numbered.Success ? $"Block {numbered.Groups["number"].Value}" : value;
    }

    private static string Identity(string? value) => Collapse(value).ToUpperInvariant();

    private static string Collapse(string? value)
        => Regex.Replace(value?.Trim() ?? "", @"\s+", " ");

    /// What the reviewer must resolve before the draft can become a program. Each kind is counted
    /// once and names the first few days it applies to, so the review reads as a summary rather
    /// than a log while the target points back to a concrete editor field.
    public static List<ImportReviewIssue> ReviewIssues(ImportDraft draft) => ReviewIssues(draft, ImportReviewEdits.None);

    /// The same review with the reviewer's edits applied: an exercise they have changed since the
    /// read is one they have checked, so it no longer counts toward an item or blocks by itself.
    public static List<ImportReviewIssue> ReviewIssues(ImportDraft draft, ImportReviewEdits edits)
    {
        var issues = new List<ImportReviewIssue>();
        var training = draft.Workouts.Where(w => !w.IsRestDay).ToList();

        var weekLimit = Math.Clamp(draft.SourceWeekDays ?? ProgramLimits.StandardDaysPerWeek,
            ProgramLimits.StandardDaysPerWeek, ProgramLimits.MaxDaysPerWeek);
        var overflowRows = draft.Workouts
            .GroupBy(day => day.Week)
            .SelectMany(group => group.Skip(weekLimit))
            .ToList();
        if (overflowRows.Count > 0)
        {
            var first = overflowRows[0];
            issues.Add(new ImportReviewIssue("week_day_overflow",
                $"{Count(overflowRows.Count, "day is", "days are")} over the {weekLimit}-day limit for a week. "
                + $"Delete {(overflowRows.Count == 1 ? "it" : "them")} or move {(overflowRows.Count == 1 ? "it" : "them")} to another week.",
                "warning", first.SourcePage, WorkoutLineId: first.LineId, TargetField: "week"));
        }

        var working = training.SelectMany(day => day.Exercises.SelectMany(exercise =>
            exercise.Sets.Select((set, index) => (day, exercise, set, index)))).Where(item => !item.set.Warmup).ToList();
        var loadSpecified = working.Where(item => item.set.TargetRpe is null && !HasRirTarget(item.set.Rir)
            && IsPercentageLoad(item.set.LoadText)).ToList();
        if (loadSpecified.Count > 0)
            issues.Add(new ImportReviewIssue("percentage_load_without_rpe",
                $"{Count(loadSpecified.Count, "working set has", "working sets have")} a percentage load prescription and no RIR target; the load is preserved as source text. {Naming(loadSpecified.Select(item => item.day))}",
                "info", loadSpecified[0].set.SourcePage ?? loadSpecified[0].day.SourcePage,
                WorkoutLineId: loadSpecified[0].day.LineId, ExerciseLineId: loadSpecified[0].exercise.LineId,
                SetIndex: loadSpecified[0].index, TargetField: "targetRpe"));

        var unrated = working.Where(item => item.set.TargetRpe is null && !HasRirTarget(item.set.Rir)
            && !IsPercentageLoad(item.set.LoadText)).ToList();
        AddUnspecified(issues, edits, unrated, "rpe_unspecified", "rpe_unread", "targetRpe", item => item.set.RpeSource,
            "working set has", "working sets have", "no target RIR");

        // The first movement of a superset rests only after its partner, so a table prints "-" for
        // it and a session skips that rest anyway; it is not a rest the document left out.
        var unrested = working.Where(item => item.set.RestSeconds is null && string.IsNullOrWhiteSpace(item.set.RestText)
            && !LeadsIntoPartner(item.day, item.exercise)).ToList();
        AddUnspecified(issues, edits, unrested, "rest_unspecified", "rest_unread", "rest", item => item.set.RestSource,
            "set has", "sets have", "no stated rest");

        issues.AddRange(PartialRepConflicts(training));
        issues.AddRange(ImportSetInstructionReview.Issues(training));

        if (draft.Workouts.FirstOrDefault(day => !ValidWeek(day.Week)) is { } invalidWeek)
            issues.Add(new ImportReviewIssue("program_week_out_of_range", "Program weeks must be between 1 and 104. Change the day’s week in the review.",
                "warning", invalidWeek.SourcePage, WorkoutLineId: invalidWeek.LineId, TargetField: "week"));
        var weeks = draft.Workouts.Select(day => day.Week).Where(ValidWeek).Distinct().Order().ToList();
        var missingWeeksBetweenPhases = new List<int>();
        var phases = GroupDraftPhases(draft.Workouts.Where(day => ValidWeek(day.Week)).ToList());
        for (var index = 1; index < weeks.Count; index++)
        {
            if (weeks[index] == weeks[index - 1] + 1) continue;
            var missingWeeks = Enumerable.Range(weeks[index - 1] + 1, weeks[index] - weeks[index - 1] - 1).ToList();
            foreach (var missingWeek in missingWeeks)
            {
                var coveredByPhaseGap = phases.Any(phase =>
                {
                    var phaseWeeks = phase.Select(day => day.Week).Distinct().Order().ToList();
                    return phaseWeeks.Count > 1 && phaseWeeks[0] < missingWeek && phaseWeeks[^1] > missingWeek;
                });
                if (!coveredByPhaseGap) missingWeeksBetweenPhases.Add(missingWeek);
            }
        }
        if (missingWeeksBetweenPhases.Count > 0)
        {
            var firstMissingWeek = missingWeeksBetweenPhases[0];
            var nextDay = draft.Workouts.Where(day => day.Week > firstMissingWeek).MinBy(day => day.Week)!;
            var uniqueMissingWeeks = missingWeeksBetweenPhases.Distinct().Order().ToList();
            var missing = string.Join(", ", uniqueMissingWeeks);
            var gapMessage = uniqueMissingWeeks.Count == 1
                ? $"Program week {missing} has no days. Add the missing week or move later days in the review."
                : $"Program weeks {missing} have no days. Add the missing weeks or move later days in the review.";
            issues.Add(new ImportReviewIssue("program_week_gap",
                gapMessage,
                "warning", nextDay.SourcePage, WorkoutLineId: nextDay.LineId, TargetField: "week"));
        }

        // A gap is reported on the first day after it, where the missing week would go.
        foreach (var phase in phases)
        {
            var phaseWeeks = phase.Select(day => day.Week).Distinct().OrderBy(week => week).ToList();
            for (var index = 1; index < phaseWeeks.Count; index++)
                if (phaseWeeks[index] != phaseWeeks[index - 1] + 1 && phase.First(day => day.Week == phaseWeeks[index]) is { } after)
                    issues.Add(new ImportReviewIssue("phase_week_gap",
                        $"{(string.IsNullOrWhiteSpace(phase[0].Phase) ? "This phase" : $"'{phase[0].Phase}'")} jumps from week {phaseWeeks[index - 1]} to week {phaseWeeks[index]}; check that nothing is missing.",
                        "warning", after.SourcePage, WorkoutLineId: after.LineId, TargetField: "week"));
        }
        return issues.Where(issue => !edits.Reviewed(issue))
            .Select(issue => issue with { KeepKey = ImportReviewEdits.KeepKey(issue) }).ToList();
    }

    /// The rep count of each range-of-motion segment an exercise note prescribes, in order
    /// ("first 7 reps bottom half of ROM, next 7 top half, last 7 full ROM" is 7, 7, 7).
    internal static List<int> RomSegmentCounts(string? notes)
        => RomRepSegment.Matches(notes ?? "").Cast<Match>()
            .Select(match => int.TryParse(match.Groups["count"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var count) ? count : 0)
            .ToList();

    /// Instructions can prescribe a compound partial-rep sequence that conflicts with a set's
    /// printed reps cell. Keep both source values and require the reviewer to resolve the conflict.
    private static List<ImportReviewIssue> PartialRepConflicts(IEnumerable<DraftWorkout> training)
    {
        var issues = new List<ImportReviewIssue>();
        foreach (var day in training)
        foreach (var exercise in day.Exercises)
        {
            var segmentCounts = RomSegmentCounts(exercise.Notes);
            if (segmentCounts.Count < 2) continue;
            var total = segmentCounts.Sum();
            if (total <= 0) continue;

            var conflicts = exercise.Sets.Select((set, index) => (Set: set, Index: index))
                .Where(item => !item.Set.Warmup && RepTargetConflicts(item.Set, total)).ToList();
            if (conflicts.Count == 0) continue;

            var targets = conflicts.Select(item => item.Set.RepsText?.Trim())
                .Where(value => !string.IsNullOrWhiteSpace(value)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            var printedTargets = targets.Count == 0 ? "the printed rep target"
                : $"printed target{(targets.Count == 1 ? "" : "s")} {string.Join(", ", targets)}";
            var sequence = string.Join("+", segmentCounts);
            var dayName = string.IsNullOrWhiteSpace(day.Name) ? "the printed day" : day.Name;
            issues.Add(new ImportReviewIssue(PartialRepReviewCode,
                $"{Count(conflicts.Count, "working set has", "working sets have")} {printedTargets}, which conflicts with the ROM instructions ({sequence} = {total} reps). Check the rep prescription. On {dayName}.",
                "warning", conflicts[0].Set.SourcePage ?? exercise.SourcePage ?? day.SourcePage,
                ExerciseLineId: exercise.LineId, SetIndex: conflicts[0].Index, TargetField: "repMin"));
        }
        return issues;
    }

    private static bool RepTargetConflicts(DraftSet set, int instructedTotal)
    {
        var text = set.RepsText?.Trim();
        if (string.IsNullOrWhiteSpace(text))
        {
            if (set.RepMin is not { } min || set.RepMax is not { } max || min <= 0 || max < min) return false;
            return instructedTotal < min || instructedTotal > max;
        }

        if (CompoundRepTarget.IsMatch(text))
        {
            var total = Regex.Matches(text, @"\d+").Cast<Match>()
                .Sum(match => int.TryParse(match.Value, NumberStyles.None, CultureInfo.InvariantCulture, out var count) ? count : 0);
            return total != instructedTotal;
        }

        var match = RepTarget.Match(text);
        if (!match.Success || !int.TryParse(match.Groups["min"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var low))
            return false;
        var high = match.Groups["max"].Success
            && int.TryParse(match.Groups["max"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var upper) ? upper : low;
        return instructedTotal < low || instructedTotal > high;
    }

    /// A value the page leaves blank, "-" or N/A is its own statement and only noted. One the read
    /// could not confirm against the printed table may be printed and lost, so review has to look.
    private static void AddUnspecified(List<ImportReviewIssue> issues, ImportReviewEdits edits,
        List<(DraftWorkout day, DraftExercise exercise, DraftSet set, int index)> items, string statedCode, string unreadCode,
        string field, Func<(DraftWorkout day, DraftExercise exercise, DraftSet set, int index), string> source,
        string one, string many, string missing)
    {
        // An unread value on an exercise the reviewer has since edited has been looked at, so it
        // no longer counts and the item moves on to the next exercise still waiting for a check.
        var unread = items.Where(item => source(item) == "inferred" && !edits.ExerciseEdited(item.exercise.LineId)).ToList();
        var stated = items.Where(item => source(item) != "inferred").ToList();
        if (stated.Count > 0)
            issues.Add(Unspecified(statedCode, stated, field, "info",
                $"{Count(stated.Count, one, many)} {missing} in the PDF; {(stated.Count == 1 ? "it remains" : "they remain")} unspecified. {Naming(stated.Select(item => item.day))}"));
        if (unread.Count > 0)
            issues.Add(Unspecified(unreadCode, unread, field, "warning",
                $"{Count(unread.Count, one, many)} {missing}, and the PDF table does not show it as blank. Check {(unread.Count == 1 ? "it" : "them")} against the PDF and fill in or clear the value. {Naming(unread.Select(item => item.day))}"));
    }

    private static ImportReviewIssue Unspecified(string code,
        List<(DraftWorkout day, DraftExercise exercise, DraftSet set, int index)> items, string field, string severity, string message)
        => new(code, message, severity, items[0].set.SourcePage ?? items[0].day.SourcePage,
            WorkoutLineId: items[0].day.LineId, ExerciseLineId: items[0].exercise.LineId,
            SetIndex: items[0].index, TargetField: field);

    private static bool LeadsIntoPartner(DraftWorkout day, DraftExercise exercise)
    {
        var index = day.Exercises.IndexOf(exercise);
        return !string.IsNullOrWhiteSpace(exercise.SequenceGroup) && index >= 0 && index + 1 < day.Exercises.Count
            && string.Equals(day.Exercises[index + 1].SequenceGroup, exercise.SequenceGroup, StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsPercentageLoad(string? value)
        => !string.IsNullOrWhiteSpace(value) && Regex.IsMatch(value.Trim(),
            @"^\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?\s*%\s*(?:1\s*RM)?$",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    /// A stated reps-in-reserve target: a number, a range ("1-2") or a floor ("5+"). The last two are real targets,
    /// judged by their harder end, so a set that states one is not missing its effort.
    private static bool HasRirTarget(string? value)
        => value is not null && RirTarget.Match(value.Trim()) is { Success: true } match
            && double.Parse(match.Groups["low"].Value, CultureInfo.InvariantCulture) <= 10
            && (!match.Groups["high"].Success || double.Parse(match.Groups["high"].Value, CultureInfo.InvariantCulture) <= 10);

    private static readonly Regex RirTarget = new(@"^(?<low>[0-9]+(?:\.[0-9]+)?)(?:\s*[-–]\s*(?<high>[0-9]+(?:\.[0-9]+)?))?\+?$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static string Count(int count, string one, string many)
        => count == 1 ? $"1 {one}" : $"{count} {many}";

    /// Which days a counted issue falls on, without listing a hundred of them.
    private static string Naming(IEnumerable<DraftWorkout> days)
    {
        var names = days.Select(day => day.Name.Trim()).Where(name => name.Length > 0).Distinct().ToList();
        if (names.Count == 0) return "";
        var shown = names.Take(3).ToList();
        return names.Count <= shown.Count
            ? $"On {string.Join(", ", shown)}."
            : $"On {string.Join(", ", shown)} and {names.Count - shown.Count} more.";
    }

    public static async Task ValidateDraft(ImportDraft draft, CatalogService catalog, CancellationToken ct)
    {
        Validation.Name(draft.ProgramName, "Program name");
        Validation.Require(draft.Workouts is { Count: > 0 and <= 400 }, "A program needs between 1 and 400 days.");
        Validation.Require(draft.Workouts.All(w => w.Week is > 0 and <= 104), "Program weeks must be between 1 and 104.");
        Validation.Require(draft.Workouts.Select(w => w.LineId).Distinct().Count() == draft.Workouts.Count, "A program contains duplicate workout rows.");
        foreach (var phase in Versions(draft).SelectMany(GroupDraftPhases))
        {
            // Phase weeks count from one inside their phase. Imported drafts are renumbered before
            // they get here, so reaching this with a gap means an edit introduced one.
            var phaseWeeks = phase.Select(w => w.PhaseWeek).Distinct().OrderBy(value => value).ToList();
            Validation.Require(phaseWeeks.Count == 0 || phaseWeeks.Select((value, index) => value == index + 1).All(value => value),
                $"Phase '{phase[0].Phase}' has a missing phase week. Review the weeks before accepting it.", 422);
        }
        foreach (var workout in draft.Workouts) await ValidateWorkout(workout, catalog, ct);
    }

    private static bool ValidWeek(int week) => week is > 0 and <= 104;

    public static async Task ValidateWorkout(DraftWorkout workout, CatalogService catalog, CancellationToken ct)
    {
        Validation.Require(ValidWeek(workout.Week), "Program weeks must be between 1 and 104.");
        Validation.Name(workout.Name, "Workout name");
        Validation.Text(workout.Block, 80, "Block"); Validation.Text(workout.Phase, 120, "Phase");
        Validation.Text(workout.Focus, 120, "Focus"); Validation.Text(workout.Notes, 2000, "Workout notes");
        Validation.Require(workout.PhaseWeek is > 0 and <= 104, "Phase week must be between 1 and 104.");
        Validation.Require(workout.IsRestDay ? workout.Exercises is { Count: 0 } : workout.Exercises is { Count: > 0 and <= 40 },
            workout.IsRestDay ? "A rest day cannot contain exercises." : "Each workout needs between 1 and 40 exercises.");
        ExternalImportSupersets.Validate(workout.Exercises);
        var trackingModes = await catalog.TrackingModesFor(workout.Exercises.Select(exercise => exercise.ExerciseId), ct);
        foreach (var exercise in workout.Exercises)
        {
            Validation.Name(exercise.SourceName, "Exercise name", 160); Validation.Text(exercise.Notes, 1000, "Exercise notes");
            Validation.Require(exercise.SourcePage is null || exercise.SourcePage.Value is > 0 and <= ProgramLimits.MaxSourcePage, "Exercise source page is invalid.");
            Validation.Text(exercise.SequenceGroup, 8, "Sequence group"); Validation.Substitutions(exercise.Substitutions);
            Validation.ExerciseRestSeconds(exercise.RestSeconds);
            Validation.Prescriptions(exercise.Sets.Select(ToPrescription).ToList(),
                timed: exercise.ExerciseId is { } id && trackingModes.ContainsKey(id));
            foreach (var set in exercise.Sets)
            {
                Validation.Require(set.SourcePage is null || set.SourcePage.Value is > 0 and <= ProgramLimits.MaxSourcePage, "Set source page is invalid.");
                foreach (var source in new[] { set.RepsSource, set.RpeSource, set.RestSource })
                    Validation.Require(source is "extracted" or "inferred" or "userEdited", "Unknown provenance label.");
            }
        }
        await catalog.RequireAllActive(workout.Exercises.Select(exercise => exercise.ExerciseId), ct);
    }

    /// Numbers each phase's weeks from one. A document regularly labels a phase — a deload week
    /// most of all — while letting the block's week counter run on, so the phase arrives as "week
    /// five of one week". That is a numbering convention, not a missing week: the phase's real
    /// order is its absolute weeks, which are left exactly as the document stated them.
    public static (List<DraftWorkout> Workouts, bool Renumbered) NormalizePhaseWeeks(List<DraftWorkout> workouts)
    {
        var mapped = new Dictionary<Guid, int>();
        foreach (var phase in GroupDraftPhases(workouts))
        {
            var order = phase.Select(day => day.PhaseWeek).Distinct().OrderBy(week => week)
                .Select((week, index) => (Week: week, Position: index + 1))
                .ToDictionary(item => item.Week, item => item.Position);
            foreach (var day in phase) mapped[day.LineId] = order[day.PhaseWeek];
        }
        if (!workouts.Any(day => mapped.TryGetValue(day.LineId, out var week) && week != day.PhaseWeek)) return (workouts, false);
        return (workouts.Select(day => mapped.TryGetValue(day.LineId, out var week) && week != day.PhaseWeek
            ? day with { PhaseWeek = week }
            : day).ToList(), true);
    }

    /// Versions of one program in a single file (a full run and each phase alone) share week numbers and differ in
    /// phase, so grouping their days together interleaves them. Each version is judged by itself; days outside every
    /// version are judged together. A draft without versions is one version.
    public static ImportDraft NumberPhaseWeeks(ImportDraft draft)
    {
        var numbered = Versions(draft).SelectMany(version => NormalizePhaseWeeks(version).Workouts).ToDictionary(day => day.LineId);
        return draft with { Workouts = [.. draft.Workouts.Select(day => numbered[day.LineId])] };
    }

    public static List<List<DraftWorkout>> Versions(ImportDraft draft)
    {
        var members = (draft.AlternativeGroups ?? [])
            .Where(group => group.Members.Count > 0 && group.Members.All(member => member.Kind == ImportAlternativeKinds.Program))
            .SelectMany(group => group.Members).Select(member => (member.DayLineIds ?? []).ToHashSet()).ToList();
        if (members.Count == 0) return [draft.Workouts];
        var versions = members.Select(ids => draft.Workouts.Where(day => ids.Contains(day.LineId)).ToList()).ToList();
        versions.Add([.. draft.Workouts.Where(day => !members.Any(ids => ids.Contains(day.LineId)))]);
        return [.. versions.Where(version => version.Count > 0)];
    }

    public static List<List<DraftWorkout>> GroupDraftPhases(IEnumerable<DraftWorkout> workouts)
    {
        var ordered = workouts.Select((workout, index) => (workout, index))
            .OrderBy(item => item.workout.Week).ThenBy(item => item.index).Select(item => item.workout).ToList();
        var groups = new List<List<DraftWorkout>>();
        foreach (var workout in ordered)
        {
            var previous = groups.Count == 0 ? null : groups[^1][^1];
            var same = previous is not null &&
                string.Equals(previous.Block?.Trim() ?? "", workout.Block?.Trim() ?? "", StringComparison.OrdinalIgnoreCase) &&
                string.Equals(previous.Phase?.Trim() ?? "", workout.Phase?.Trim() ?? "", StringComparison.OrdinalIgnoreCase);
            var reset = previous is not null && previous.PhaseWeek > 1 && workout.Week > previous.Week && workout.PhaseWeek <= previous.PhaseWeek;
            if (groups.Count == 0 || !same || reset) groups.Add([]);
            groups[^1].Add(workout);
        }
        return groups;
    }

    public static SetPrescription ToPrescription(DraftSet set)
        => new(set.RepMin, set.RepMax, set.TargetRpe, set.RestSeconds, set.Tempo, set.LoadText, set.Notes,
            set.RepsText, set.RestText, set.Rir, set.Warmup, set.RepsSource, set.RpeSource, set.RestSource,
            SourcePage: set.SourcePage);
}
