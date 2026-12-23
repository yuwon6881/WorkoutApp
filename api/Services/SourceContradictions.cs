using System.Globalization;
using System.Text.RegularExpressions;

namespace Workout.Api.Services;

/// Coaching that disagrees with the numbers printed beside it. SetIndex is the first set it concerns, when it concerns one.
internal sealed record SourceContradiction(string Code, string Message, DraftWorkout Day, DraftExercise Exercise, int? SetIndex = null);

/// Finds instructions an exercise cannot follow as written. Both values are kept; only the user can say which one counts.
internal static class SourceContradictions
{
    private static readonly Regex RepSegment = new(
        @"(?<count>\d{1,3})\s*(?:reps?\s+)?(?:(?:in|at|from|through|over)\s+)?(?:the\s+)?(?:(?:top|bottom)\s+" + RangeOfMotionText.Range + "|" + RangeOfMotionText.EndRange
        + @"|(?:top|bottom)[-\s]half|(?:full|complete)(?:[-\s]range)?\s+(?:rom|reps?))\b",
        RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex CompoundReps = new(@"^\s*\d+(?:\s*[/+]\s*\d+)+\s*$", RegexOptions.Compiled | RegexOptions.CultureInvariant);
    private static readonly Regex SimpleReps = new(@"^\s*(?<min>\d+)(?:\s*(?:[-–]|to)\s*(?<max>\d+))?\s*$",
        RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex NumberedSet = new(@"\b(?:for|on)\s+(?:working\s+)?set\s+(?<number>\d{1,2})\b",
        RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    public static IEnumerable<SourceContradiction> Find(IEnumerable<DraftWorkout> workouts)
        => workouts.SelectMany(day => day.Exercises.SelectMany(exercise => Partials(day, exercise).Concat(Effort(day, exercise)).Concat(SetCount(day, exercise))));

    /// The rep count of each range-of-motion segment an exercise note prescribes, in order
    /// ("first 7 reps bottom half of ROM, next 7 top half, last 7 full ROM" is 7, 7, 7).
    public static List<int> RepSegments(string? notes) => [.. RepSegment.Matches(notes ?? "").Select(match => Number(match.Groups["count"]))];

    /// A note can prescribe a sequence of partial reps whose total is not the printed rep target.
    private static IEnumerable<SourceContradiction> Partials(DraftWorkout day, DraftExercise exercise)
    {
        var segments = RepSegments(exercise.Notes);
        var total = segments.Sum();
        // "1 full rep, then 1 bottom-half rep" describes how one rep is done, not a sequence of reps to add up.
        if (segments.Count < 2 || segments.Any(count => count < 2)) yield break;
        var conflicts = exercise.Sets.Select((set, index) => (Set: set, Index: index)).Where(item => !item.Set.Warmup && Disagrees(item.Set, total)).ToList();
        if (conflicts.Count == 0) yield break;
        var printed = conflicts.Select(item => item.Set.RepsText?.Trim()).Where(text => !string.IsNullOrWhiteSpace(text)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        var targets = printed.Count == 0 ? "a rep target" : $"the printed target{(printed.Count == 1 ? "" : "s")} {string.Join(", ", printed)}";
        yield return new("rep_technique_conflict",
            $"{(conflicts.Count == 1 ? "1 working set has" : $"{conflicts.Count} working sets have")} {targets}, but the range-of-motion instructions add up to {string.Join("+", segments)} = {total} reps.",
            day, exercise, conflicts[0].Index);
    }

    private static bool Disagrees(DraftSet set, int instructed)
    {
        var text = set.RepsText?.Trim();
        if (string.IsNullOrWhiteSpace(text)) return set.RepMin is { } min and > 0 && set.RepMax is { } max && max >= min && (instructed < min || instructed > max);
        if (CompoundReps.IsMatch(text)) return Regex.Matches(text, @"\d+").Sum(Number) != instructed;
        if (SimpleReps.Match(text) is not { Success: true } match) return false;
        var low = Number(match.Groups["min"]);
        return instructed < low || instructed > (match.Groups["max"].Success ? Number(match.Groups["max"]) : low);
    }

    private static IEnumerable<SourceContradiction> Effort(DraftWorkout day, DraftExercise exercise)
    {
        var notes = exercise.Notes ?? "";
        var allToFailure = Says(notes, @"\b(?:these\s+all|all\s+(?:the\s+)?(?:working\s+)?sets?|every\s+(?:working\s+)?set)\b")
            && Says(notes, @"\b(?:go(?:es)?|train(?:ed)?|take|taken|push(?:ed)?|work(?:ed)?|perform(?:ed)?|done|bring|brought)\b[^.;!?]{0,40}\bto\s+(?:(?:true|technical|muscular|absolute|complete)\s+)?failure\b")
            && !Says(notes, @"\b(?:not|never|don't|avoid|last|final|close|near|nearly|almost|short)\b");
        var reserved = exercise.Sets.FindIndex(set => !set.Warmup && (set.TargetRpe is >= 6 and < 10 || Regex.IsMatch(set.Rir ?? "", @"^[1-9]")));
        if (allToFailure && reserved >= 0)
            yield return new("effort_instruction_conflict", "The coaching says every set goes to failure, but the printed effort leaves reps in reserve.", day, exercise, reserved);
        if (Says(notes, @"\bavoid\s+failure\b|\bdo\s+not\s+(?:go|train|take.{0,30})\s+to\s+failure\b")
            && Says(notes, @"\b(?:final|last)\s+set\s+of\s+each\s+exercise\s+to\s+failure\b|\bLSTF:\s*Y\b"))
            yield return new("effort_instruction_conflict", "The coaching says to avoid failure, but also to take the final set to failure.", day, exercise);
    }

    /// A note that instructs a numbered set cannot silently refer past the sets the exercise has.
    private static IEnumerable<SourceContradiction> SetCount(DraftWorkout day, DraftExercise exercise)
    {
        var count = exercise.Sets.Count(set => !set.Warmup);
        var named = NumberedSet.Matches(exercise.Notes ?? "").Select(match => Number(match.Groups["number"])).DefaultIfEmpty(0).Max();
        if (count == 0 || named <= count) yield break;
        yield return new("working_set_instruction_conflict", $"The note describes working set {named}, but the exercise has {(count == 1 ? "1 working set" : $"{count} working sets")}.", day, exercise);
    }

    private static bool Says(string text, string pattern) => Regex.IsMatch(text, pattern, RegexOptions.IgnoreCase);

    private static int Number(Capture digits) => int.TryParse(digits.Value, NumberStyles.None, CultureInfo.InvariantCulture, out var number) ? number : 0;
}
