using System.Security.Cryptography;
using System.Text;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// What a whole program says that no single field shows: missing or overfull weeks, coaching that contradicts its own
/// numbers, and values the source left out.
internal static class ProgramDocumentFindings
{
    private const int MaxNamed = 5;

    public static void Structure(ProgramDraft draft, ExpandedProgram program, ProgramDocumentErrors errors)
    {
        if (draft.Workouts.All(day => day.IsRestDay)) errors.Add("$.program.days", "A program needs at least one training day.");
        var weeks = draft.Workouts.GroupBy(day => day.Week).OrderBy(week => week.Key).ToList();
        if (weeks[0].Key != 1)
            errors.Add(program.Day(weeks[0].First().LineId).Path, $"Program weeks count from 1. This program starts at week {weeks[0].Key}.");
        for (var index = 1; index < weeks.Count; index++)
        {
            var missing = Enumerable.Range(weeks[index - 1].Key + 1, weeks[index].Key - weeks[index - 1].Key - 1).ToList();
            if (missing.Count > 0)
                errors.Add(program.Day(weeks[index].First().LineId).Path,
                    $"{(missing.Count == 1 ? "Week" : "Weeks")} {string.Join(", ", missing)} {(missing.Count == 1 ? "has" : "have")} no days. Add the missing days, or renumber the weeks after them.");
        }
        if (weeks.Count > 1) RepeatLabels(program.DocumentDays, errors);
        var limit = Math.Clamp(draft.SourceWeekDays ?? ProgramLimits.StandardDaysPerWeek, ProgramLimits.StandardDaysPerWeek, ProgramLimits.MaxDaysPerWeek);
        foreach (var week in weeks.Where(week => week.Count() > limit))
            errors.Add(program.Day(week.ElementAt(limit).LineId).Path, $"Week {week.Key} has {week.Count()} days, more than {limit}. Move the extra days to their own week, "
                + $"or set sourceWeekDays (up to {ProgramLimits.MaxDaysPerWeek}) when the source prints a longer cycle.");
    }

    /// Contradictions inside the source. A key names the content the user looked at rather than its place, so moving a day
    /// keeps the answer and changing the exercise asks again.
    public static List<ProgramContradiction> Contradictions(ProgramDraft draft, ExpandedProgram program, IReadOnlyCollection<string> kept)
    {
        return [.. SourceContradictions.Find(draft.Workouts)
            .Select(found => new ProgramContradiction(Key(found), program.ExercisePath(found.Exercise.LineId, found.SetIndex), $"{found.Day.Name}, {found.Exercise.SourceName}: {found.Message}"))
            .GroupBy(item => item.Key, StringComparer.Ordinal).Select(same => same.First() with { Occurrences = same.Count() })
            .Where(item => !kept.Contains(item.Key))];
    }

    private static string Key(SourceContradiction found)
    {
        var content = Bytes(new { found.Day.Name, found.Exercise.SourceName, found.Exercise.Notes, found.Message,
            Sets = found.Exercise.Sets.Select(set => new { set.Warmup, set.RepMin, set.RepMax, set.RepsText, set.TargetRpe, set.Rir }) });
        return $"{found.Code}:{Convert.ToHexStringLower(SHA256.HashData(content))[..16]}";
    }

    private static byte[] Bytes<T>(T value) => Encoding.UTF8.GetBytes(Json.Write(value));

    /// Things that stop nothing but that the user should hear.
    public static IEnumerable<string> Notes(ProgramDraft draft, ExerciseNameResolver names, bool trackRir)
    {
        var working = draft.Workouts.SelectMany(day => day.Exercises.SelectMany(exercise => exercise.Sets.Where(set => !set.Warmup).Select(set => (day, exercise, set)))).ToList();
        var unrated = working.Count(item => item.set.TargetRpe is null && string.IsNullOrWhiteSpace(item.set.Rir) && PercentageLoad.Parse(item.set.LoadText) is null
            && !names.IsTimed(item.exercise.ExerciseId));
        if (trackRir && unrated > 0) yield return $"{Sets(unrated)} no effort target (RPE or RIR), and will stay without one.";
        // The first exercise of a superset hands over to its partner, so it has no rest to state.
        var unrested = working.Count(item => item.set.RestSeconds is null && string.IsNullOrWhiteSpace(item.set.RestText) && item.exercise.RestSeconds is null
            && !LeadsIntoPartner(item.day, item.exercise));
        if (unrested > 0) yield return $"{Sets(unrested)} no rest time, so the user's default rest applies.";

        var linked = draft.Workouts.SelectMany(day => day.Exercises).Where(exercise => exercise.ExerciseId is not null)
            .DistinctBy(exercise => (CatalogService.Normalize(exercise.SourceName), exercise.ExerciseId)).ToList();
        foreach (var exercise in linked.Where(exercise => names.IsRemembered(exercise.SourceName) && names.Match(exercise.SourceName).ExerciseId == exercise.ExerciseId).Take(MaxNamed))
            yield return $"{exercise.SourceName} is linked to {names.NameOf(exercise.ExerciseId!.Value)}, the way this account linked it before.";
        var open = linked.Where(exercise => names.OtherBuild(exercise.SourceName, exercise.ExerciseId!.Value) is not null).Select(exercise => names.NameOf(exercise.ExerciseId!.Value)).Distinct().ToList();
        if (open.Count > 0)
            yield return $"The source does not say plate-loaded or weight-stack for some machines. They are linked to {string.Join(", ", open.Take(MaxNamed))}{(open.Count > MaxNamed ? $" and {open.Count - MaxNamed} more" : "")}.";
        var elsewhere = linked.Where(exercise => !names.AtActiveGym(exercise.ExerciseId!.Value)).Select(exercise => names.NameOf(exercise.ExerciseId!.Value)).Distinct().ToList();
        if (elsewhere.Count > 0)
            yield return $"{names.GymName} does not have the equipment for {string.Join(", ", elsewhere.Take(MaxNamed))}{(elsewhere.Count > MaxNamed ? $" and {elsewhere.Count - MaxNamed} more" : "")}.";
    }

    private static bool LeadsIntoPartner(DraftWorkout day, DraftExercise exercise)
    {
        var next = day.Exercises.IndexOf(exercise) + 1;
        return !string.IsNullOrWhiteSpace(exercise.SequenceGroup) && next < day.Exercises.Count
            && string.Equals(day.Exercises[next].SequenceGroup, exercise.SequenceGroup, StringComparison.OrdinalIgnoreCase);
    }

    private static void RepeatLabels(IReadOnlyList<ConvertedDay> days, ProgramDocumentErrors errors)
    {
        foreach (var day in days)
        {
            if (day.Draft.IsRestDay) continue;
            if (string.IsNullOrWhiteSpace(day.Draft.RepeatGroup))
                errors.Add($"{day.Path}.repeatGroup",
                    $"Say which training day {day.Draft.Name} is. Give every week in which this day comes back the same repeatGroup, and a day that never comes back a name of its own.");
            foreach (var group in day.Exercises.GroupBy(ex => ExerciseSlots.MovementKey(ex.Draft.SourceName, ex.Draft.LineId)).Where(g => g.Count() > 1))
                foreach (var ex in group.Where(e => string.IsNullOrWhiteSpace(e.Draft.RepeatRole)))
                    errors.Add($"{ex.Path}.repeatRole",
                        $"{ex.Draft.SourceName} is on this day more than once. Give each one its own repeatRole, such as top-set and back-off, and use the same ones every week.");
        }
    }

    private static string Sets(int count) => count == 1 ? "1 working set has" : $"{count} working sets have";
}
