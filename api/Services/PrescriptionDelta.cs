using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// One removed set. Ties are the other positions whose removal would have left the same list:
/// a removal among identical rows is only repeated on a target whose rows there are identical too.
internal sealed record RemovedPrescription(int Index, bool Warmup, int[]? Ties = null);

internal sealed record PrescriptionDelta(List<RemovedPrescription> Removed, Dictionary<int, JsonObject> Patches, List<SetPrescription> Appended)
{
    public bool Changed => Removed.Count > 0 || Patches.Count > 0 || Appended.Count > 0;

    /// Known removals (set identities the workout kept) are applied first, whatever the final
    /// count, so removing one set and adding another is read as exactly that. Positions are only
    /// inferred for removals the identities do not explain.
    public static PrescriptionDelta Between(List<SetPrescription> before, List<SetPrescription> after, bool planned = false, Queue<int>? knownRemovals = null)
    {
        var working = before.ToList();
        var removed = new List<RemovedPrescription>();
        while (knownRemovals is { Count: > 0 })
        {
            var index = knownRemovals.Dequeue();
            removed.Add(new(index, working[index].Warmup));
            working.RemoveAt(index);
        }
        while (working.Count > after.Count)
        {
            var scores = Enumerable.Range(0, working.Count)
                .Select(i => working.Where((_, at) => at != i).Zip(after).Count(pair => pair.First == pair.Second)).ToList();
            var best = scores.Max();
            var tied = Enumerable.Range(0, working.Count).Where(i => scores[i] == best).ToList();
            // Trimming the last of identical rows is by far the likeliest edit.
            var index = tied[^1];
            removed.Add(new(index, working[index].Warmup, tied.Count > 1 ? tied.Where(i => i != index).ToArray() : null));
            working.RemoveAt(index);
        }
        var patches = new Dictionary<int, JsonObject>();
        for (var i = 0; i < Math.Min(working.Count, after.Count); i++)
        {
            var old = Node(working[i]);
            var next = Node(after[i]);
            // Finished sessions compare prescriptions separately from actual logged values.
            var structural = StructureFields.Where(field => !Same(field, old[field], next[field])).ToList();
            if (planned)
                foreach (var fields in new string[][] { ["repMin", "repMax", "repsText"], ["loadText"], ["restSeconds", "restText"] })
                    if (fields.Any(field => !Same(field, old[field], next[field]))) structural.AddRange(fields);
            if (structural.Count == 0) continue;
            if (structural.Contains(StructureFlag) || IsAmrap(working[i]) != IsAmrap(after[i])) structural.AddRange(EffortFields);
            var patch = new JsonObject();
            foreach (var field in structural) patch[field] = next[field]?.DeepClone();
            patches[i] = patch;
        }
        return new(removed, patches, after.Skip(working.Count).ToList());
    }

    private const string StructureFlag = "warmup";
    private static readonly string[] StructureFields = [StructureFlag, "notes"];
    private static readonly string[] EffortFields = ["targetRpe", "rir"];

    /// Fields a program progresses week to week. A target planning its own value keeps it.
    private static readonly HashSet<string> ProgressionFields = ["repMin", "repMax", "repsText", "loadText", "targetRpe", "rir"];
    private static readonly Regex TopSet = new(@"\btop\s?set\b", RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex BackOff = new(@"\bback[- ]?off\b", RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static bool IsAmrap(SetPrescription set)
        => set.Notes?.Contains("AMRAP", StringComparison.OrdinalIgnoreCase) == true;

    /// A set's job within its exercise, mirrored by `setRole` in `web/src/lib/setChangeFit.ts`.
    public static string Kind(SetPrescription set)
    {
        if (set.Warmup) return "warmup";
        if (SetTechniques.Of(set.Notes) is { } technique) return technique;
        if (IsAmrap(set)) return "amrap";
        var notes = set.Notes ?? "";
        if (TopSet.IsMatch(notes)) return "top";
        if (BackOff.IsMatch(notes)) return "backoff";
        return "working";
    }

    // Where a value came from is bookkeeping, and an empty note is no note: neither is a change to
    // the program, so a set switched to another type and back does not count as edited.
    private static readonly HashSet<string> Provenance = ["repsSource", "rpeSource", "restSource"];

    private static bool Same(string field, JsonNode? before, JsonNode? after)
    {
        if (Provenance.Contains(field) || JsonNode.DeepEquals(before, after)) return true;
        static bool Blank(JsonNode? node) => node is null || node is JsonValue value && value.TryGetValue<string>(out var text) && text.Length == 0;
        return Blank(before) && Blank(after);
    }

    private static JsonObject Node(SetPrescription set) => JsonSerializer.SerializeToNode(set, Json.Options)!.AsObject();

    /// Whether every removed and patched position holds a set of the same job, at the same place
    /// among sets of that job, and a tied removal does not have to pick between different rows.
    public bool Fits(List<SetPrescription> source, List<SetPrescription> target)
    {
        var a = source.Select(Kind).ToList();
        var b = target.Select(Kind).ToList();
        var rows = target.ToList();
        bool Matches(int i) => i < a.Count && i < b.Count && a[i] == b[i]
            && a.Take(i).Count(k => k == a[i]) == b.Take(i).Count(k => k == b[i]);
        foreach (var removal in Removed)
        {
            if (b.Count <= 1 || !Matches(removal.Index)) return false;
            if ((removal.Ties ?? []).Any(tie => tie >= rows.Count || rows[tie] != rows[removal.Index])) return false;
            a.RemoveAt(removal.Index);
            b.RemoveAt(removal.Index);
            rows.RemoveAt(removal.Index);
        }
        return Patches.Keys.All(Matches) && b.Count + Appended.Count <= 24;
    }

    /// The progression values (reps, load, effort) the target plans differently from the source's
    /// original, with each set's position in the target's original order.
    public List<(int Index, string Field)> OwnProgression(List<SetPrescription> source, List<SetPrescription> target)
    {
        var original = source.ToList();
        var next = target.ToList();
        var positions = Enumerable.Range(0, target.Count).ToList();
        foreach (var removal in Removed)
        {
            if (removal.Index >= next.Count || removal.Index >= original.Count) return [];
            original.RemoveAt(removal.Index);
            next.RemoveAt(removal.Index);
            positions.RemoveAt(removal.Index);
        }
        var own = new List<(int, string)>();
        foreach (var (index, patch) in Patches)
        {
            if (index >= next.Count || index >= original.Count) continue;
            var mine = Node(next[index]);
            var theirs = Node(original[index]);
            foreach (var field in patch.Select(p => p.Key).Where(ProgressionFields.Contains))
                if (!Same(field, mine[field], theirs[field])) own.Add((positions[index], field));
        }
        return own;
    }

    /// Applies the delta. Given the source's original sets, a progression value the target plans
    /// for itself is left alone, so a later week's own reps are never flattened to this one's.
    public List<SetPrescription> Apply(List<SetPrescription> current, bool timed = false, List<SetPrescription>? source = null)
    {
        var next = current.ToList();
        var original = source?.ToList();
        foreach (var removal in Removed)
        {
            if (removal.Index < next.Count && next.Count > 1) next.RemoveAt(removal.Index);
            if (original is not null && removal.Index < original.Count) original.RemoveAt(removal.Index);
        }
        foreach (var (index, patch) in Patches)
        {
            if (index >= next.Count) continue;
            var row = Node(next[index]);
            var theirs = original is not null && index < original.Count ? Node(original[index]) : null;
            foreach (var field in patch)
            {
                if (theirs is not null && ProgressionFields.Contains(field.Key) && !Same(field.Key, row[field.Key], theirs[field.Key])) continue;
                row[field.Key] = field.Value?.DeepClone();
            }
            next[index] = row.Deserialize<SetPrescription>(Json.Options)!;
        }
        foreach (var row in Appended) if (next.Count < 24) next.Add(row);
        Validation.Prescriptions(next, timed: timed);
        return next;
    }
}
