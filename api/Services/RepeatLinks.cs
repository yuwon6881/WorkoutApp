using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// The recurrence links a program carries: a day's repeat group names its recurring workout day,
/// an exercise's repeat role names its job on that day. Finish-time changes travel along them as
/// confirmed repeats, so a link that is ambiguous must never look confirmed.
/// Mirrored for the editor's warnings by `web/src/lib/recurrenceIssues.ts`.
public static class RepeatLinks
{
    public const int MaxLength = 80;

    /// Slot is the exercise's stable place in the plan, which it keeps when it is swapped.
    public sealed record Row(string? Role, string MovementKey, Guid? Slot = null);
    public sealed record Day(string Label, string? Group, IReadOnlyList<Row> Rows);

    public static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    public static void ValidateLength(string? value, string name)
        => Validation.Text(Clean(value), MaxLength, name);

    /// Plain-language problems: a label held twice on one day, or one group and label naming
    /// different movements on different days.
    ///
    /// Of a program that is already saved only the links an edit introduces are held to that. The
    /// ones it holds, and the ones an exercise kept while it was swapped, may name different
    /// movements: one day can be trained differently, and a passed day keeps what was trained.
    /// Readers never carry a change along such a link (`WorkoutService.FinishChoices`).
    public static List<string> Problems(IReadOnlyCollection<Day> days, IReadOnlyCollection<Day>? stored = null)
    {
        var held = Links(stored ?? []).ToList();
        var heldSlots = held.Where(link => link.Slot is not null).Select(link => (link.Group, link.Role, link.Slot)).ToHashSet();
        var kept = held.Concat(Links(days).Where(link => heldSlots.Contains((link.Group, link.Role, link.Slot))))
            .Select(link => (link.Group, link.Role, link.MovementKey)).ToHashSet();
        var problems = new List<string>();
        var holders = new Dictionary<(string Group, string Role), Dictionary<string, List<string>>>();
        foreach (var day in days)
        {
            var group = Clean(day.Group);
            foreach (var role in day.Rows.Select(r => Clean(r.Role)).OfType<string>().GroupBy(r => r).Where(g => g.Count() > 1))
                problems.Add($"{day.Label} uses the exercise link \"{role.Key}\" more than once. Give each exercise its own link.");
            if (group is null) continue;
            foreach (var row in day.Rows)
            {
                if (Clean(row.Role) is not { } role) continue;
                var byMovement = holders.TryGetValue((group, role), out var found) ? found : holders[(group, role)] = [];
                (byMovement.TryGetValue(row.MovementKey, out var labels) ? labels : byMovement[row.MovementKey] = []).Add(day.Label);
            }
        }
        foreach (var ((group, role), byMovement) in holders.Where(pair => pair.Value.Count > 1
            && !pair.Value.Keys.All(movement => kept.Contains((pair.Key.Group, pair.Key.Role, movement)))))
            problems.Add($"Day group \"{group}\" links \"{role}\" to different exercises ({string.Join(", ", byMovement.Values.Select(v => v[0]))}). " +
                "Use a different link for a different exercise.");
        return problems;
    }

    private static IEnumerable<(string Group, string Role, string MovementKey, Guid? Slot)> Links(IEnumerable<Day> days)
        => days.SelectMany(day => day.Rows.Select(row => (Group: Clean(day.Group), Role: Clean(row.Role), row.MovementKey, row.Slot)))
            .Where(link => link.Group is not null && link.Role is not null)
            .Select(link => (link.Group!, link.Role!, link.MovementKey, link.Slot));

    /// An imported draft whose links are ambiguous loses only the ambiguous exercise links, so
    /// the review shows those exercises as unlinked instead of confirmed repeats. Within one
    /// group and label the movement most days use keeps it; a tie keeps none.
    public static List<DraftWorkout> Untangle(List<DraftWorkout> days)
    {
        static string Key(DraftExercise e) => ImportValidation.MovementKey(e.SourceName, e.LineId);
        var keep = new HashSet<(string, string, string)>();
        foreach (var group in days.Where(d => Clean(d.RepeatGroup) is not null).SelectMany(d => d.Exercises.Where(e => Clean(e.RepeatRole) is not null)
                     .Select(e => (Group: Clean(d.RepeatGroup)!, Role: Clean(e.RepeatRole)!, Movement: Key(e)))).GroupBy(x => (x.Group, x.Role)))
        {
            var ranked = group.GroupBy(x => x.Movement).Select(g => (g.Key, Count: g.Count())).OrderByDescending(x => x.Count).ToList();
            if (ranked.Count == 1 || ranked[0].Count > ranked[1].Count) keep.Add((group.Key.Group, group.Key.Role, ranked[0].Key));
        }
        return days.Select(day =>
        {
            var group = Clean(day.RepeatGroup);
            var duplicates = day.Exercises.Select(e => Clean(e.RepeatRole)).OfType<string>().GroupBy(r => r).Where(g => g.Count() > 1).Select(g => g.Key).ToHashSet();
            var exercises = day.Exercises.Select(e =>
            {
                var role = Clean(e.RepeatRole);
                var safe = role is not null && !duplicates.Contains(role) && (group is null || keep.Contains((group, role, Key(e))));
                return safe ? e with { RepeatRole = role } : e with { RepeatRole = null };
            }).ToList();
            return day with { RepeatGroup = group, Exercises = exercises };
        }).ToList();
    }
}

/// Saving a program, an edited program or a single program day refuses ambiguous links.
internal static class RepeatLinkRules
{
    private static RepeatLinks.Row Row(TemplateExerciseInput e) => new(e.RepeatRole, ImportValidation.MovementKey(e.SourceName, Guid.NewGuid()), e.SlotKey);
    private static RepeatLinks.Row Row(TemplateExercise e) => new(e.RepeatRole, ImportValidation.MovementKey(e.SourceName, e.Id), e.SlotKey);

    public static RepeatLinks.Day Day(int week, string name, string? group, IEnumerable<TemplateExerciseInput> exercises)
        => new($"Week {week} · {name}", group, exercises.Select(Row).ToList());

    public static RepeatLinks.Day Day(WorkoutTemplate day, IEnumerable<TemplateExercise> rows)
        => new($"Week {day.Week} · {day.Name}", day.RepeatGroup, rows.Select(Row).ToList());

    public static void Require(IEnumerable<RepeatLinks.Day> days, IEnumerable<(string? Group, IEnumerable<string?> Roles)> lengths,
        IEnumerable<RepeatLinks.Day>? stored = null)
    {
        foreach (var (group, roles) in lengths)
        {
            RepeatLinks.ValidateLength(group, "Day group");
            foreach (var role in roles) RepeatLinks.ValidateLength(role, "Exercise link");
        }
        var problems = RepeatLinks.Problems(days.ToList(), stored?.ToList());
        Validation.Require(problems.Count == 0, problems.FirstOrDefault() ?? "", 422);
    }
}
