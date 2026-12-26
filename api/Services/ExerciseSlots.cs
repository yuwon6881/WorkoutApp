using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Workout.Api.Services;

/// Which written exercises are the same movement, and which rows of a program are one recurring slot.
internal static class ExerciseSlots
{
    /// A written name means one movement however the page cased or punctuated it. A "pick one"
    /// placeholder is one decision wherever it appears, and a row the user added and has not renamed
    /// is its own movement: its name says nothing about which one, so it is keyed by the row.
    public static string MovementKey(string? sourceName, Guid rowId)
        => IsAddedPlaceholder(sourceName) ? $"row\u001f{rowId}"
            : IsRecurringChoice(sourceName) ? $"choice\u001f{ChoiceIdentity(sourceName)}"
            : CatalogMatching.Expand(CatalogService.Normalize(sourceName ?? ""));

    /// Gives every exercise the identity of its recurring slot. The key is deliberately based on the
    /// block, workout name, and exercise position: a document may spell the same movement differently
    /// on one page and still mean the same slot.
    public static ProgramDraft Assign(ProgramDraft draft)
        => draft with
        {
            Workouts = [.. draft.Workouts.Select(workout =>
            {
                var day = string.IsNullOrWhiteSpace(workout.Block) ? workout : workout with { Block = CanonicalBlock(workout.Block) };
                var signatures = day.Exercises.Select((exercise, position) => Signature(day, position, exercise.SourceName)).ToList();
                // A day may ask for two choices under one name; the second is its own slot, the same one every time the day recurs.
                return day with { Exercises = [.. day.Exercises.Select((exercise, position) =>
                {
                    var earlier = signatures.Take(position).Count(signature => signature == signatures[position]);
                    return exercise with { SlotKey = StableGuid(earlier == 0 ? signatures[position] : $"{signatures[position]}\u001f{earlier}") };
                })] };
            })]
        };

    /// A "pick one" placeholder is a single decision for the whole program, however the document
    /// places it, so it is keyed by its name rather than by the day and position it falls on.
    private static string Signature(DraftWorkout workout, int position, string? sourceName)
        => IsRecurringChoice(sourceName)
            ? $"choice\u001f{ChoiceIdentity(sourceName)}"
            : $"{CanonicalBlock(workout.Block).ToUpperInvariant()}\u001f{DayIdentity(workout.Name)}\u001f{position}";

    private static string CanonicalBlock(string? block)
    {
        var value = Collapse(block);
        var numbered = Regex.Match(value, @"^block\s+(?<number>\d+)$", RegexOptions.IgnoreCase);
        return numbered.Success ? $"Block {numbered.Groups["number"].Value}" : value;
    }

    /// Whether two days are the same workout when neither carries a repeat group: the same title
    /// (ignoring week numbers) and at least half of their movements in common.
    public static bool SameDay(string? name, IEnumerable<string> movements, string? otherName, IEnumerable<string> otherMovements)
    {
        if (DayIdentity(name) != DayIdentity(otherName)) return false;
        var (one, other) = (movements.ToHashSet(), otherMovements.ToHashSet());
        return one.Count > 0 && one.Intersect(other).Count() * 2 >= one.Union(other).Count();
    }

    /// A day's name without the week it falls in. "Week 3 day 2" is the same session as "Week 4
    /// day 2", so the week a title carries must not split one recurring slot into one per week.
    private static string DayIdentity(string? name)
    {
        var withoutWeek = Regex.Replace(Collapse(name), @"\b(?:week|wk)\s*\d+[a-z]?\b", " ", RegexOptions.IgnoreCase);
        var trimmed = Collapse(Regex.Replace(withoutWeek, @"^[\s\-–:|·,]+|[\s\-–:|·,]+$", ""));
        return trimmed.Length > 0 ? trimmed.ToUpperInvariant() : Identity(name);
    }

    /// A lone placeholder is printed "... 1" whether or not a second one exists. A higher ordinal
    /// genuinely names a further placeholder and is kept.
    private static string ChoiceIdentity(string? sourceName) => Regex.Replace(Identity(sourceName), @"\s+1$", "");

    private static bool IsRecurringChoice(string? sourceName)
        => Regex.IsMatch(sourceName ?? "", @"\b(?:your\s+choice|weak\s+point|pick\s+one|choose\s+one)\b", RegexOptions.IgnoreCase);

    /// The name the builder gives a row the user adds. Keep in step with `isPlaceholderName` in the web app.
    private static bool IsAddedPlaceholder(string? sourceName)
        => Regex.IsMatch(sourceName ?? "", @"^\s*new\s+exercise\s*$", RegexOptions.IgnoreCase);

    private static string Identity(string? value) => Collapse(value).ToUpperInvariant();

    private static string Collapse(string? value) => Regex.Replace(value?.Trim() ?? "", @"\s+", " ");

    private static Guid StableGuid(string value)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(value));
        Span<byte> guid = stackalloc byte[16];
        bytes.AsSpan(0, 16).CopyTo(guid);
        guid[6] = (byte)((guid[6] & 0x0F) | 0x50);
        guid[8] = (byte)((guid[8] & 0x3F) | 0x80);
        return new Guid(guid);
    }
}
