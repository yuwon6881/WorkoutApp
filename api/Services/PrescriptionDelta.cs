using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// One removed set. Ties are the other positions whose removal would have left the same list:
/// a removal among identical rows is only repeated on a target whose rows there are identical too.
internal sealed record RemovedPrescription(int Index, bool Warmup, int[]? Ties = null);

internal sealed record PrescriptionDelta(
    List<RemovedPrescription> Removed,
    Dictionary<int, JsonObject> Patches,
    List<SetPrescription> Appended,
    List<SetPrescription>? AddedWarmups = null,
    bool Replace = false)
{
    public bool Changed => Replace || Removed.Count > 0 || Patches.Count > 0 || Appended.Count > 0 || AddedWarmups is { Count: > 0 };

    internal static bool IsBecomingWarmup(JsonObject patch)
        => patch[StructureFlag] is JsonValue value && value.TryGetValue<bool>(out var flag) && flag;

    /// Matches sets by their saved set IDs so leading warm-ups and moved working sets are never
    /// misread as edits on unrelated positions. Returns null for older snapshots without IDs.
    public static PrescriptionDelta? BetweenByIds(
        List<SetPrescription> before,
        List<SetPrescription> after,
        IReadOnlyList<Guid?> originalIds,
        IReadOnlyList<Guid?> remainingIds,
        bool planned = true)
    {
        if (originalIds.Count != before.Count || remainingIds.Count != after.Count
            || originalIds.Count == 0 || originalIds.Any(id => id is null))
            return null;

        var origById = new Dictionary<Guid, int>(originalIds.Count);
        for (var i = 0; i < originalIds.Count; i++)
            if (!origById.TryAdd(originalIds[i]!.Value, i)) return null;

        var survivors = new List<(int After, int Orig)>();
        for (var j = 0; j < after.Count; j++)
            if (remainingIds[j] is { } id && origById.TryGetValue(id, out var orig))
                survivors.Add((j, orig));

        // A working set converted to a warm-up that jumped ahead of an earlier surviving set
        // is treated as removing that working set and adding a cleared warm-up at the front.
        var movedToWarmup = survivors
            .Where(s => !before[s.Orig].Warmup && after[s.After].Warmup
                && survivors.Any(other => other.Orig < s.Orig && other.After > s.After))
            .Select(s => s.Orig)
            .ToHashSet();

        var keptSurvivors = survivors.Where(s => !movedToWarmup.Contains(s.Orig)).ToDictionary(s => s.Orig, s => s.After);

        // Pair added sets with removed original sets that have the exact same prescription (for
        // example a set removed and brought back by Restore with a new ID), treating them as kept.
        var survivorOrigSet = survivors.Select(s => s.Orig).ToHashSet();
        var unmatchedOrig = Enumerable.Range(0, before.Count).Where(i => !survivorOrigSet.Contains(i)).ToList();
        var pairedAfter = new HashSet<int>();
        for (var j = 0; j < after.Count; j++)
        {
            if (remainingIds[j] is { } id && origById.ContainsKey(id)) continue;
            var matchIdx = unmatchedOrig.FindIndex(i => SameSet(before[i], after[j]));
            if (matchIdx < 0) continue;
            var orig = unmatchedOrig[matchIdx];
            unmatchedOrig.RemoveAt(matchIdx);
            keptSurvivors[orig] = j;
            pairedAfter.Add(j);
        }

        var removedOrig = Enumerable.Range(0, before.Count)
            .Where(i => !keptSurvivors.ContainsKey(i))
            .OrderByDescending(i => i)
            .ToList();

        var addedWarmups = new List<SetPrescription>();
        var appended = new List<SetPrescription>();
        for (var j = 0; j < after.Count; j++)
        {
            if (pairedAfter.Contains(j)) continue;
            if (remainingIds[j] is { } id && origById.TryGetValue(id, out var orig))
            {
                if (movedToWarmup.Contains(orig))
                    addedWarmups.Add(ClearForWarmup(after[j]));
                continue;
            }
            if (after[j].Warmup) addedWarmups.Add(SanitizeAddedWarmup(after[j]));
            else appended.Add(after[j]);
        }

        if (removedOrig.Count == before.Count && addedWarmups.Count + appended.Count > 0)
        {
            var replacement = addedWarmups.Concat(appended).ToList();
            if (replacement.Count == before.Count && Enumerable.Range(0, before.Count).All(i => SameSet(before[i], replacement[i])))
                return new([], [], []);
            return new(removedOrig.Select(i => new RemovedPrescription(i, before[i].Warmup)).ToList(),
                [], appended, addedWarmups.Count > 0 ? addedWarmups : null, Replace: true);
        }

        var removed = removedOrig.Select(i => new RemovedPrescription(i, before[i].Warmup)).ToList();
        var survivorOrigs = keptSurvivors.Keys.OrderBy(i => i).ToList();
        var patches = new Dictionary<int, JsonObject>();
        for (var workingIndex = 0; workingIndex < survivorOrigs.Count; workingIndex++)
        {
            var orig = survivorOrigs[workingIndex];
            var patch = BuildPatch(before[orig], after[keptSurvivors[orig]], planned);
            if (patch is not null) patches[workingIndex] = patch;
        }
        return new(removed, patches, appended, addedWarmups.Count > 0 ? addedWarmups : null);
    }

    /// Position-based fallback for older snapshots without saved set identities.
    public static PrescriptionDelta Between(List<SetPrescription> before, List<SetPrescription> after, bool planned = false)
    {
        var working = before.ToList();
        var removed = new List<RemovedPrescription>();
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
            var patch = BuildPatch(working[i], after[i], planned);
            if (patch is not null) patches[i] = patch;
        }
        return new(removed, patches, after.Skip(working.Count).ToList());
    }

    private const string StructureFlag = "warmup";
    private static readonly string[] StructureFields = [StructureFlag, "notes"];
    private static readonly string[] EffortFields = ["targetRpe", "rir"];
    private static readonly string[] WarmupClearedFields = ["repMin", "repMax", "repsText", "loadText", "targetRpe", "rir"];

    /// Fields a program progresses week to week. A target planning its own value keeps it.
    private static readonly HashSet<string> ProgressionFields = ["repMin", "repMax", "repsText", "loadText", "targetRpe", "rir"];
    private static readonly Regex TopSet = new(@"\btop\s?set\b", RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex BackOff = new(@"\bback[- ]?off\b", RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static SetPrescription SanitizeAddedWarmup(SetPrescription set)
        => set with { Warmup = true, TargetRpe = null, Rir = null };

    private static SetPrescription ClearForWarmup(SetPrescription set)
        => set with { Warmup = true, RepMin = null, RepMax = null, RepsText = null, LoadText = null, TargetRpe = null, Rir = null };

    private static JsonObject? BuildPatch(SetPrescription oldSet, SetPrescription nextSet, bool planned)
    {
        var old = Node(oldSet);
        var next = Node(nextSet);
        if (planned && !oldSet.Warmup && nextSet.Warmup)
        {
            var warmupPatch = new JsonObject { [StructureFlag] = true };
            foreach (var field in WarmupClearedFields) warmupPatch[field] = null;
            if (!Same("notes", old["notes"], next["notes"])) warmupPatch["notes"] = next["notes"]?.DeepClone();
            if (new[] { "restSeconds", "restText" }.Any(field => !Same(field, old[field], next[field])))
                foreach (var field in new[] { "restSeconds", "restText" }) warmupPatch[field] = next[field]?.DeepClone();
            return warmupPatch;
        }
        // Finished sessions compare prescriptions separately from actual logged values.
        var structural = StructureFields.Where(field => !Same(field, old[field], next[field])).ToList();
        if (planned)
            foreach (var fields in new string[][] { ["repMin", "repMax", "repsText"], ["loadText"], ["restSeconds", "restText"] })
                if (fields.Any(field => !Same(field, old[field], next[field]))) structural.AddRange(fields);
        if (structural.Count == 0) return null;
        if (structural.Contains(StructureFlag) || IsAmrap(oldSet) != IsAmrap(nextSet)) structural.AddRange(EffortFields);
        var patch = new JsonObject();
        foreach (var field in structural) patch[field] = next[field]?.DeepClone();
        return patch;
    }

    private static bool SameSet(SetPrescription before, SetPrescription after)
    {
        var old = Node(before);
        var next = Node(after);
        return old.All(pair => Same(pair.Key, pair.Value, next[pair.Key]))
            && next.All(pair => Same(pair.Key, old[pair.Key], pair.Value));
    }

    private static readonly Regex AmrapClause = new(@"[,;.\n—–/]+", RegexOptions.Compiled | RegexOptions.CultureInvariant);
    private static readonly Regex AmrapWord = new(@"\b(?:amrap|failure)\b", RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex AmrapCautionBefore = new(@"\b(?:close|near(?:ly|ing)?|almost|approach(?:ing)?|short\s+of|shy\s+of|reps?\s+of|from|before|no|not|never|avoid(?:ing)?|without|rather\s+than|instead\s+of|cannot|[a-z]+n['’]t)\s+(?:(?:to|you|we|go(?:ing)?|get(?:ting)?|train(?:ing)?|tak(?:e|ing)|push(?:ing)?|work(?:ing)?|reach(?:ing)?|hit(?:ting)?|quite|all\s+the\s+way|be|it|this|these|any|every|each|sets?|the|a|an|muscular|muscle|mechanical|technical|form|concentric|positive|complete|total|true|absolute|momentary)\s+)*$", RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    private static readonly Regex AmrapCautionAfter = new(@"^\s+(?:(?:is|was)\s+not\b|not\s+(?:needed|required|necessary|allowed|the\s+goal)\b|isn['’]t\b|should\s+(?:not\s+)?be\s+avoided\b)", RegexOptions.Compiled | RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static bool IsAmrap(SetPrescription set)
    {
        if (string.IsNullOrWhiteSpace(set.Notes)) return false;
        foreach (var raw in AmrapClause.Split(set.Notes))
        {
            var clause = raw.Trim();
            if (clause.Length == 0) continue;
            foreach (Match match in AmrapWord.Matches(clause))
                if (!AmrapCautionBefore.IsMatch(clause[..match.Index]) && !AmrapCautionAfter.IsMatch(clause[(match.Index + match.Length)..]))
                    return true;
        }
        return false;
    }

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
        if (Replace)
        {
            var count = (AddedWarmups?.Count ?? 0) + Appended.Count;
            return count is >= Validation.MinPrescriptionSets and <= 24
                && source.Select(Kind).SequenceEqual(target.Select(Kind));
        }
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
        return Patches.Keys.All(Matches) && b.Count + (AddedWarmups?.Count ?? 0) + Appended.Count <= 24;
    }

    /// The progression values (reps, load, effort) the target plans differently from the source's
    /// original, with each set's position in the target's original order.
    public List<(int Index, string Field)> OwnProgression(List<SetPrescription> source, List<SetPrescription> target)
    {
        if (Replace)
        {
            var replaceOwn = new List<(int, string)>();
            for (var i = 0; i < Math.Min(source.Count, target.Count); i++)
            {
                var mine = Node(target[i]);
                var theirs = Node(source[i]);
                foreach (var field in ProgressionFields)
                    if (!Same(field, mine[field], theirs[field])) replaceOwn.Add((i, field));
            }
            return replaceOwn;
        }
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
            if (index >= next.Count || index >= original.Count || IsBecomingWarmup(patch)) continue;
            var mine = Node(next[index]);
            var theirs = Node(original[index]);
            foreach (var field in patch.Select(p => p.Key).Where(ProgressionFields.Contains))
                if (!Same(field, mine[field], theirs[field])) own.Add((positions[index], field));
        }
        return own;
    }

    /// Applies all selected parts for one target row against its ORIGINAL positions:
    /// patches first, then removals from highest to lowest, then new warm-ups, then appended sets.
    public static List<SetPrescription> Apply(
        IReadOnlyList<PrescriptionDelta> parts,
        List<SetPrescription> current,
        List<SetPrescription>? source = null,
        bool timed = false)
    {
        if (parts.Any(p => p.Replace))
        {
            Validation.Require(parts.Count == 1, "These set changes conflict. Review the selected days.", 409);
            var replaced = (parts[0].AddedWarmups ?? []).Concat(parts[0].Appended).ToList();
            Validation.Require(replaced.Count is >= Validation.MinPrescriptionSets and <= 24,
                "These set changes conflict. Review the selected days.", 409);
            Validation.Prescriptions(replaced, timed: timed);
            return replaced;
        }
        var mergedPatches = MergePatches(parts);
        var removals = parts.SelectMany(p => p.Removed).Select(r => r.Index).Distinct().OrderByDescending(i => i).ToList();
        var newWarmups = parts.SelectMany(p => p.AddedWarmups ?? []).ToList();
        var appended = parts.SelectMany(p => p.Appended).ToList();

        var entries = current.Select(s => (WasWarmup: s.Warmup, Set: s)).ToList();
        foreach (var (index, patch) in mergedPatches.OrderBy(p => p.Key))
        {
            if (index >= entries.Count) continue;
            var theirs = source is not null && index < source.Count ? source[index] : null;
            entries[index] = (entries[index].WasWarmup, ApplyPatch(entries[index].Set, patch, theirs));
        }
        foreach (var index in removals)
            if (index < entries.Count) entries.RemoveAt(index);

        var next = PlaceSets(entries, newWarmups, appended);
        Validation.Require(next.Count is >= Validation.MinPrescriptionSets and <= 24,
            "These set changes conflict. Review the selected days.", 409);
        Validation.Prescriptions(next, timed: timed);
        return next;
    }

    internal static int ChangedPatchCount(IReadOnlyList<PrescriptionDelta> parts, List<SetPrescription> current, List<SetPrescription>? source = null)
    {
        var mergedPatches = MergePatches(parts);
        var removed = parts.SelectMany(p => p.Removed).Select(r => r.Index).ToHashSet();
        var count = 0;
        foreach (var (index, patch) in mergedPatches)
        {
            if (removed.Contains(index) || index >= current.Count) continue;
            var theirs = source is not null && index < source.Count ? source[index] : null;
            if (!SameSet(current[index], ApplyPatch(current[index], patch, theirs))) count++;
        }
        return count;
    }

    private static Dictionary<int, JsonObject> MergePatches(IReadOnlyList<PrescriptionDelta> parts)
    {
        var merged = new Dictionary<int, JsonObject>();
        foreach (var part in parts)
            foreach (var (index, patch) in part.Patches)
            {
                if (!merged.TryGetValue(index, out var target))
                    merged[index] = target = new JsonObject();
                foreach (var pair in patch) target[pair.Key] = pair.Value?.DeepClone();
            }
        return merged;
    }

    private static SetPrescription ApplyPatch(SetPrescription current, JsonObject patch, SetPrescription? source)
    {
        var row = Node(current);
        var theirs = source is not null ? Node(source) : null;
        var clearWarmup = IsBecomingWarmup(patch);
        foreach (var field in patch)
        {
            if (!clearWarmup && theirs is not null && ProgressionFields.Contains(field.Key) && !Same(field.Key, row[field.Key], theirs[field.Key])) continue;
            row[field.Key] = field.Value?.DeepClone();
        }
        return row.Deserialize<SetPrescription>(Json.Options)!;
    }

    private static List<SetPrescription> PlaceSets(
        List<(bool WasWarmup, SetPrescription Set)> entries,
        IEnumerable<SetPrescription> addedWarmups,
        IEnumerable<SetPrescription> appended)
    {
        var existingWarmups = entries.Where(e => e.WasWarmup && e.Set.Warmup).Select(e => e.Set);
        var turnedWarmups = entries.Where(e => !e.WasWarmup && e.Set.Warmup).Select(e => e.Set);
        var turnedWorking = entries.Where(e => e.WasWarmup && !e.Set.Warmup).Select(e => e.Set);
        var existingWorking = entries.Where(e => !e.WasWarmup && !e.Set.Warmup).Select(e => e.Set);
        return [..existingWarmups, ..turnedWarmups, ..addedWarmups, ..turnedWorking, ..existingWorking, ..appended];
    }
}
