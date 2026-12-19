using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// One recurrence policy for every change a finished workout can carry forward. A confirmed repeat
/// is a later day in the same repeat group whose exercise holds the same role, once on each day,
/// and is the same movement. Same-movement rows that are not confirmed repeats are offered only as
/// rows the lifter picks one by one, and never for set or rest changes on a different linked day;
/// every row left out for a reason is named in the option's Excluded list.
public sealed partial class WorkoutService
{
    private static List<SetPrescription> SourceSets(PlanEdit edit)
        => Json.Read<List<SetPrescription>>(Json.Read<SessionExerciseBaseline>(edit.Exercise.BaselineJson).PrescriptionJson);

    private static bool Fits(PlanEdit edit, TemplateExercise row) => edit.Sets.Fits(SourceSets(edit), Json.Read<List<SetPrescription>>(row.SetsJson));

    private static List<(int Index, string Field)> OwnProgression(PlanEdit edit, TemplateExercise row)
        => edit.Sets.OwnProgression(SourceSets(edit), Json.Read<List<SetPrescription>>(row.SetsJson));

    private static IEnumerable<(PlanEdit edit, FinishOption option)> Choices(List<PlanEdit> edits,
        List<WorkoutTemplate> days, List<TemplateExercise> rows, ProgramLockState locks)
    {
        var byDay = rows.ToLookup(r => r.TemplateId);
        foreach (var original in edits)
        {
            var home = original.Home;
            var source = original.Day;
            var homeKey = ImportValidation.MovementKey(home.SourceName, home.Id);
            foreach (var (field, edit, description) in Parts(original))
            {
                var targets = new List<FinishTarget>();
                var excluded = new List<string>();
                var specific = edit.Sets.Changed || edit.Rest;
                foreach (var day in days.OrderBy(d => d.Week).ThenBy(d => d.Position).ThenBy(d => d.Id))
                {
                    if (day.Week < source.Week || day.Week == source.Week && day.Position <= source.Position || locks.IsLocked(day)) continue;
                    var label = $"Week {day.Week} · {day.Name}";
                    var slots = byDay[day.Id].OrderBy(r => r.Position).ToList();
                    var linked = !string.IsNullOrWhiteSpace(source.RepeatGroup) && !string.IsNullOrWhiteSpace(day.RepeatGroup);
                    var same = linked && source.RepeatGroup == day.RepeatGroup;
                    bool Role(TemplateExercise r) => !string.IsNullOrWhiteSpace(home.RepeatRole) && r.RepeatRole == home.RepeatRole;
                    var unique = same && slots.Count(Role) == 1 && byDay[source.Id].Count(Role) == 1;
                    if (same && !string.IsNullOrWhiteSpace(home.RepeatRole) && !slots.Any(Role))
                        targets.Add(new(day.Id, label + " · no matching exercise", false, true, Reason: "This day has no exercise linked to this one."));
                    foreach (var row in slots)
                    {
                        var sameMovement = ImportValidation.MovementKey(row.SourceName, row.Id) == homeKey;
                        var rowLabel = $"{label} · {row.SourceName} (exercise {slots.IndexOf(row) + 1})";
                        if (linked && !same)
                        {
                            if (!sameMovement) continue;
                            if (specific) { excluded.Add($"{rowLabel}: a different workout day"); continue; }
                            targets.Add(Target(edit, row, rowLabel + " · different workout day", false));
                            continue;
                        }
                        if (same && Role(row) && !sameMovement)
                        {
                            excluded.Add($"{rowLabel}: linked as the same exercise but it is a different movement");
                            continue;
                        }
                        if (specific && same && !string.IsNullOrWhiteSpace(home.RepeatRole) && !string.IsNullOrWhiteSpace(row.RepeatRole) && !Role(row))
                        {
                            if (sameMovement) excluded.Add($"{rowLabel}: a different job on this day");
                            continue;
                        }
                        if (!sameMovement) continue;
                        var repeat = unique && Role(row);
                        if (same && Role(row) && !unique) rowLabel += " · linked twice on one day";
                        targets.Add(Target(edit, row, rowLabel, repeat));
                    }
                }
                yield return (edit, new($"{home.Id}/{field}", home.SourceName + " · " + description, targets,
                    $"Week {source.Week} · {source.Name}", excluded));
            }
        }
    }

    private static FinishTarget Target(PlanEdit edit, TemplateExercise row, string label, bool repeat)
    {
        if (edit.Sets.Changed && !Fits(edit, row))
            return new(row.Id, label, repeat, true, Reason: "Its set plan differs, so these set changes would land on a set with another job.");
        var own = edit.Sets.Changed ? OwnProgression(edit, row) : [];
        if (own.Count > 0)
        {
            var target = Json.Read<List<SetPrescription>>(row.SetsJson)[own[0].Index];
            return new(row.Id, label, repeat, true, Change: $"Set {own[0].Index + 1} stays {Planned(target)}",
                Reason: "It plans its own reps, load or effort, so the program's progression is kept.");
        }
        return new(row.Id, label, repeat, false, Change: Proposed(edit, row));
    }

    /// The target's current value next to the one it would get.
    private static string? Proposed(PlanEdit edit, TemplateExercise row)
    {
        if (edit.Rest) return $"Rest {Seconds(row.RestSeconds)} → {Seconds(edit.Exercise.RestSeconds)}";
        if (edit.Note) return string.IsNullOrWhiteSpace(row.Note) ? "Adds the note" : string.IsNullOrWhiteSpace(edit.Exercise.Note) ? "Removes its note" : "Replaces its note";
        if (edit.Library) return $"{row.SourceName} → {edit.Exercise.NameSnapshot}";
        if (!edit.Sets.Changed) return null;
        var sets = Json.Read<List<SetPrescription>>(row.SetsJson);
        if (edit.Sets.Removed.Count > 0) return $"{sets.Count} → {sets.Count - edit.Sets.Removed.Count} sets";
        if (edit.Sets.Appended.Count > 0) return $"{sets.Count} → {sets.Count + edit.Sets.Appended.Count} sets";
        var (index, patch) = edit.Sets.Patches.First();
        if (index >= sets.Count) return null;
        var patched = System.Text.Json.JsonSerializer.SerializeToNode(sets[index], Json.Options)!.AsObject();
        foreach (var pair in patch) patched[pair.Key] = pair.Value?.DeepClone();
        var after = System.Text.Json.JsonSerializer.Deserialize<SetPrescription>(patched, Json.Options)!;
        return $"Set {index + 1}: {Planned(sets[index])} → {Planned(after)}";
    }

    private static string Seconds(int? seconds) => seconds is { } value ? $"{value} sec" : "default";

    private static bool BlankJsonText(System.Text.Json.Nodes.JsonNode? node)
        => node is null || (node is System.Text.Json.Nodes.JsonValue value && value.TryGetValue<string>(out var text) && string.IsNullOrWhiteSpace(text));

    // Editing the exercise's rest timer updates every set prescription to match, so a set's rest
    // fields that only repeat that exercise-level rest are not a set change of their own.
    private static bool EchoesExerciseRest(PlanEdit edit, System.Text.Json.Nodes.JsonObject fields)
        => edit.Rest && edit.Exercise.RestSeconds is int exerciseRest &&
            BlankJsonText(fields["restText"]) && fields["restSeconds"]?.GetValue<int?>() == exerciseRest;

    private static readonly HashSet<string> RestFields = ["restSeconds", "restText"];

    /// True when the sets changed in more than the rest the exercise-level rest edit already carries.
    private static bool SetsChangedBeyondRest(PlanEdit edit)
        => edit.Sets.Removed.Count > 0 || edit.Sets.Appended.Count > 0 || edit.Sets.Patches.Values.Any(patch =>
            patch.Any(pair => !RestFields.Contains(pair.Key)) || !EchoesExerciseRest(edit, patch));

    private static string Planned(SetPrescription set)
    {
        var kind = PrescriptionDelta.Kind(set) switch { "warmup" => "warm-up", "working" => "working set", var other => other };
        var reps = set.RepsText is { Length: > 0 } text ? text : set.RepMin is { } min ? (set.RepMax is { } max && max != min ? $"{min}–{max}" : $"{min}") : null;
        var load = string.IsNullOrWhiteSpace(set.LoadText) ? "" : $" @ {set.LoadText}";
        return reps is null ? kind : $"{kind}, {reps} reps{load}";
    }

    // Address the original set positions. Apply patches first, then remove from the end,
    // so independently selecting any subset never shifts a later operation onto another set.
    private static IEnumerable<(string key, PlanEdit edit, string label)> Parts(PlanEdit original)
    {
        var blank = original with { Note = false, Rest = false, Library = false, Sets = new([], [], []) };
        if (original.Library) yield return ("swap", blank with { Library = true }, $"Swap to {original.Exercise.NameSnapshot}");
        if (original.Note) yield return ("note", blank with { Note = true },
            string.IsNullOrWhiteSpace(original.Exercise.Note) ? "Remove note" : $"Note: {original.Exercise.Note}");
        if (original.Rest) yield return ("rest", blank with { Rest = true },
            original.Exercise.RestSeconds is int seconds ? $"Rest {seconds} sec" : "Reset rest timer");
        var source = SourceSets(original);
        var updated = Json.Read<List<SetPrescription>>(original.Exercise.PrescriptionJson);
        var positions = Enumerable.Range(0, source.Count).ToList();
        var removed = new List<(int Position, int[]? Ties)>();
        foreach (var removal in original.Sets.Removed)
        {
            removed.Add((positions[removal.Index], removal.Ties?.Where(t => t < positions.Count).Select(t => positions[t]).ToArray()));
            positions.RemoveAt(removal.Index);
        }
        foreach (var (index, patch) in original.Sets.Patches)
        {
            var position = positions[index];
            foreach (var group in patch.GroupBy(p => p.Key switch {
                "repMin" or "repMax" or "repsText" => "reps", "loadText" => "load",
                "restSeconds" or "restText" => "rest", _ => "type"
            }))
            {
                var fields = new System.Text.Json.Nodes.JsonObject();
                foreach (var pair in group) fields[pair.Key] = pair.Value?.DeepClone();
                if (group.Key == "rest" && EchoesExerciseRest(original, fields)) continue;
                var values = string.Join("–", group.Where(p => p.Value != null).Select(p => p.Value!.ToString()).Distinct());
                if (group.Key == "type") values = Planned(updated[index]).Split(',')[0];
                if (group.Key == "rest" && fields["restSeconds"] != null) values = fields["restText"]?.ToString() ?? $"{fields["restSeconds"]} sec";
                var noun = group.Key == "type" ? "set type" : group.Key;
                yield return ($"set/{position}/{group.Key}", blank with { Sets = new([], new() { [position] = fields }, []) },
                    $"Set {position + 1} {noun}: {Planned(source[position])} → {(values.Length == 0 ? "reset" : values)}");
            }
        }
        foreach (var (position, ties) in removed.OrderByDescending(r => r.Position))
        {
            var warm = source[position].Warmup;
            yield return ($"remove/{position}", blank with { Sets = new([new(position, warm, ties is { Length: > 0 } ? ties : null)], [], []) },
                $"Remove set {position + 1} ({Planned(source[position])})");
        }
        for (var i = 0; i < original.Sets.Appended.Count; i++)
        {
            var set = original.Sets.Appended[i];
            yield return ($"add/{i}", blank with { Sets = new([], [], [set]) },
                $"Add set {positions.Count + i + 1} ({Planned(set)})");
        }
    }
}
