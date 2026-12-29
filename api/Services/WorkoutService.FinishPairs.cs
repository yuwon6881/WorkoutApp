using Workout.Api.Data;

namespace Workout.Api.Services;

public sealed partial class WorkoutService
{
    private sealed record PairReview(FinishOption Option, Dictionary<Guid, Dictionary<Guid, string>> Writes);

    private static string SupersetGroupLetter(string? value)
        => new string((value ?? "").Trim().TakeWhile(char.IsAsciiLetter).ToArray()).ToUpperInvariant();

    private static int SupersetOrderDigit(string? value, int fallback)
    {
        var digits = new string((value ?? "").Trim().SkipWhile(char.IsAsciiLetter).TakeWhile(char.IsAsciiDigit).ToArray());
        return int.TryParse(digits, out var order) ? order : fallback + 1;
    }

    // Each connected superset change is reviewed separately (`pairs/0`, `pairs/1`, ...).
    // Groups that exchanged an exercise stay in one option so a swap never leaves half applied.
    private static List<PairReview> ReviewPairs(List<SessionExercise> exercises, List<WorkoutTemplate> days,
        List<TemplateExercise> rows, ProgramLockState locks, HashSet<Guid> outdated, bool skipUnchanged = false)
    {
        string BaselineGroup(SessionExercise e)
            => e.BaselineJson.Length > 0 ? Json.Read<SessionExerciseBaseline>(e.BaselineJson).SequenceGroup : "";
        var changed = exercises.Where(e => e.BaselineJson.Length > 0
            ? BaselineGroup(e) != e.SequenceGroup
            : SupersetGroupLetter(e.SequenceGroup).Length > 0).ToList();
        if (changed.Count == 0) return [];

        // Union-find groups connected by an exercise that moved between them.
        var parent = new Dictionary<string, string>();
        string Find(string g)
        {
            if (!parent.TryGetValue(g, out var p)) return parent[g] = g;
            return p == g ? g : parent[g] = Find(p);
        }
        void Union(string a, string b)
        {
            var ra = Find(a);
            var rb = Find(b);
            if (ra != rb) parent[ra] = rb;
        }
        foreach (var ex in changed)
        {
            var before = SupersetGroupLetter(BaselineGroup(ex));
            var after = SupersetGroupLetter(ex.SequenceGroup);
            if (before.Length > 0) Find(before);
            if (after.Length > 0) Find(after);
            if (before.Length > 0 && after.Length > 0) Union(before, after);
        }

        var components = parent.Keys.GroupBy(Find)
            .Select(group => group.OrderBy(g => g, StringComparer.Ordinal).ToList())
            .Select(letters =>
            {
                var set = letters.ToHashSet();
                var members = exercises.Where(e =>
                    set.Contains(SupersetGroupLetter(BaselineGroup(e))) || set.Contains(SupersetGroupLetter(e.SequenceGroup)))
                    .OrderBy(e => e.Position).ToList();
                return (Letters: letters, Members: members, FirstPos: members.Count > 0 ? members[0].Position : int.MaxValue);
            })
            .Where(c => c.Members.Count > 0)
            .OrderBy(c => c.FirstPos)
            .ThenBy(c => c.Letters[0], StringComparer.Ordinal)
            .ToList();

        var byDay = rows.ToLookup(r => r.TemplateId);
        var reviews = new List<PairReview>();
        foreach (var component in components)
        {
            if (component.Members.Any(e => outdated.Contains(e.Id))) continue;
            var source = component.Members.Select(e => rows.SingleOrDefault(r => r.Id == e.SourceTemplateExerciseId)).ToList();
            if (source.Any(r => r == null)) continue;
            var home = days.Single(d => d.Id == source[0]!.TemplateId);
            var otherDays = OtherDays(home, days, byDay);
            var targets = new List<FinishTarget>();
            var writes = new Dictionary<Guid, Dictionary<Guid, string>>();
            foreach (var day in days.OrderBy(d => d.Week).ThenBy(d => d.Position))
            {
                if (day.Week < home.Week || day.Week == home.Week && day.Position <= home.Position || locks.IsLocked(day)) continue;
                var same = !string.IsNullOrWhiteSpace(home.RepeatGroup) && home.RepeatGroup == day.RepeatGroup;
                // A different workout day is never paired by movement name: the same rule as every other finish change.
                if (otherDays.Contains(day.Id)) continue;
                var slots = rows.Where(r => r.TemplateId == day.Id).ToList();
                var mapped = new Dictionary<Guid, string>();
                var labels = new List<string>();
                var repeat = same;
                for (var i = 0; i < component.Members.Count; i++)
                {
                    var from = source[i]!;
                    var linked = same && !string.IsNullOrWhiteSpace(from.RepeatRole)
                        && rows.Count(r => r.TemplateId == home.Id && r.RepeatRole == from.RepeatRole) == 1;
                    repeat &= linked;
                    var matches = slots.Where(r => linked ? r.RepeatRole == from.RepeatRole :
                        ExerciseSlots.MovementKey(r.SourceName, r.Id) == ExerciseSlots.MovementKey(from.SourceName, from.Id)).ToList();
                    if (matches.Count != 1 || !mapped.TryAdd(matches[0].Id, component.Members[i].SequenceGroup)) break;
                    var afterGroup = SupersetGroupLetter(component.Members[i].SequenceGroup);
                    labels.Add(matches[0].SourceName + $" ({matches[0].RepeatRole ?? ("slot " + (matches[0].Position + 1))}) → " + (afterGroup == "" ? "unpaired" : component.Members[i].SequenceGroup));
                }
                var occupied = slots.Where(r => mapped.ContainsKey(r.Id)).Select(r => SupersetGroupLetter(r.SequenceGroup))
                    .Concat(mapped.Values.Select(SupersetGroupLetter)).Where(g => g.Length > 0).ToHashSet();
                var skip = mapped.Count != component.Members.Count || slots.Any(r => !mapped.ContainsKey(r.Id) && occupied.Contains(SupersetGroupLetter(r.SequenceGroup)));
                if (skip && !same) continue;
                if (!skip && skipUnchanged && slots.All(r => !mapped.TryGetValue(r.Id, out var group) || group == r.SequenceGroup)) continue;
                if (!skip) writes.Add(day.Id, mapped);
                targets.Add(new(day.Id, $"Week {day.Week} · {day.Name} · " + (skip ? "ambiguous or conflicting pairing" : string.Join(", ", labels)), repeat, skip, Week: day.Week, Workout: day.Name));
            }
            var key = $"pairs/{reviews.Count}";
            var label = component.Letters.Count > 0 ? $"Superset {string.Join(" & ", component.Letters)} changes" : "Superset changes";
            reviews.Add(new(new(key, label, targets), writes));
        }
        return reviews;
    }

    /// Applies pairing writes to a future day, gathers each written superset at its first row in
    /// A1/A2 order, and renumbers Position 0..N-1 for the whole day.
    private static void ApplyPairWrites(List<TemplateExercise> dayRows, Dictionary<Guid, string> writes)
    {
        var ordered = dayRows.OrderBy(r => r.Position).ToList();
        foreach (var row in ordered.Where(r => writes.ContainsKey(r.Id)))
            row.SequenceGroup = writes[row.Id];
        var writtenGroups = writes.Values.Select(SupersetGroupLetter).Where(g => g.Length > 0).ToHashSet();
        var seen = new HashSet<string>();
        var groupOrder = new List<string>();
        foreach (var row in ordered)
        {
            var g = SupersetGroupLetter(row.SequenceGroup);
            if (writtenGroups.Contains(g) && seen.Add(g)) groupOrder.Add(g);
        }
        foreach (var g in groupOrder)
        {
            var firstIndex = ordered.FindIndex(r => SupersetGroupLetter(r.SequenceGroup) == g);
            if (firstIndex < 0) continue;
            var members = ordered.Select((r, idx) => (Row: r, Idx: idx))
                .Where(item => SupersetGroupLetter(item.Row.SequenceGroup) == g)
                .OrderBy(item => SupersetOrderDigit(item.Row.SequenceGroup, item.Idx))
                .ThenBy(item => item.Idx)
                .Select(item => item.Row)
                .ToList();
            if (members.Count < 2) continue;
            var outside = ordered.Where(r => SupersetGroupLetter(r.SequenceGroup) != g).ToList();
            var beforeCount = ordered.Take(firstIndex).Count(r => SupersetGroupLetter(r.SequenceGroup) != g);
            ordered = [.. outside.Take(beforeCount), .. members, .. outside.Skip(beforeCount)];
        }
        for (var i = 0; i < ordered.Count; i++) ordered[i].Position = i;
    }
}
