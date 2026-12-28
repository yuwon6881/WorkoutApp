using System.Text.Json;
using System.Text.Json.Nodes;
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
    private const string DifferentDay = " · different workout day";

    private static List<SetPrescription> SourceSets(PlanEdit edit)
        => Json.Read<List<SetPrescription>>(Json.Read<SessionExerciseBaseline>(edit.Exercise.BaselineJson).PrescriptionJson);

    private static bool Fits(PlanEdit edit, TemplateExercise row) => edit.Sets.Fits(SourceSets(edit), Json.Read<List<SetPrescription>>(row.SetsJson));

    private static List<(int Index, string Field)> OwnProgression(PlanEdit edit, TemplateExercise row)
        => edit.Sets.OwnProgression(SourceSets(edit), Json.Read<List<SetPrescription>>(row.SetsJson));

    private static HashSet<Guid> OtherDays(WorkoutTemplate source, List<WorkoutTemplate> days, ILookup<Guid, TemplateExercise> byDay)
    {
        IEnumerable<string> Movements(WorkoutTemplate d) => byDay[d.Id].Select(r => ExerciseSlots.MovementKey(r.SourceName, r.Id));
        bool Linked(WorkoutTemplate d) => !string.IsNullOrWhiteSpace(source.RepeatGroup) && !string.IsNullOrWhiteSpace(d.RepeatGroup);
        var same = days.Where(d => d.Id != source.Id && (Linked(d) ? d.RepeatGroup == source.RepeatGroup
            : ExerciseSlots.SameDay(source.Name, Movements(source), d.Name, Movements(d)))).Select(d => d.Id).ToHashSet();
        return days.Where(d => d.Id != source.Id && !same.Contains(d.Id) && (Linked(d) || same.Count > 0)).Select(d => d.Id).ToHashSet();
    }

    private static IEnumerable<(PlanEdit edit, FinishOption option)> Choices(List<PlanEdit> edits,
        List<WorkoutTemplate> days, List<TemplateExercise> rows, ProgramLockState locks, PlanReviewSnapshot? finished = null)
    {
        var byDay = rows.ToLookup(r => r.TemplateId);
        foreach (var original in edits)
        {
            var home = original.Home;
            var source = original.Day;
            var homeKey = ExerciseSlots.MovementKey(home.SourceName, home.Id);
            var otherDays = OtherDays(source, days, byDay);
            var sourceSameMovement = byDay[source.Id].OrderBy(r => r.Position)
                .Where(r => ExerciseSlots.MovementKey(r.SourceName, r.Id) == homeKey).ToList();
            var sourceOrder = sourceSameMovement.Count > 1 ? sourceSameMovement.FindIndex(r => r.Id == home.Id) : -1;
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
                        targets.Add(new(day.Id, label + " · no matching exercise", false, true, Reason: "This day has no exercise linked to this one.", Week: day.Week, Workout: day.Name));
                    var targetSameMovement = slots.Where(r => ExerciseSlots.MovementKey(r.SourceName, r.Id) == homeKey).ToList();
                    foreach (var row in slots)
                    {
                        var sameMovement = ExerciseSlots.MovementKey(row.SourceName, row.Id) == homeKey;
                        var rowLabel = $"{label} · {row.SourceName} (exercise {slots.IndexOf(row) + 1})";
                        if (otherDays.Contains(day.Id))
                        {
                            if (!sameMovement || !Applies(finished, edit, row, day)) continue;
                            if (specific) { excluded.Add($"{rowLabel}: a different workout day"); continue; }
                            targets.Add(Target(edit, row, day, rowLabel + DifferentDay, false));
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
                        if (!sameMovement || !Applies(finished, edit, row, day)) continue;
                        var repeat = unique && Role(row);
                        if (sourceOrder >= 0 && !repeat && targetSameMovement.FindIndex(r => r.Id == row.Id) != sourceOrder)
                        {
                            excluded.Add($"{rowLabel}: a different job on this day");
                            continue;
                        }
                        if (same && Role(row) && !unique) rowLabel += " · linked twice on one day";
                        targets.Add(Target(edit, row, day, rowLabel, repeat));
                    }
                }
                yield return (edit, new($"{home.Id}/{field}", home.SourceName + " · " + description, targets,
                    $"Week {source.Week} · {source.Name}", excluded));
            }
        }
    }

    private static bool Applies(PlanReviewSnapshot? finished, PlanEdit edit, TemplateExercise row, WorkoutTemplate day)
        => finished is null || finished.StillApplies(edit.Sets, edit.Library, edit.Note, edit.Rest, edit.Exercise, SourceSets(edit), row, day);

    private static FinishTarget Target(PlanEdit edit, TemplateExercise row, WorkoutTemplate day, string label, bool repeat)
    {
        if (edit.Sets.Changed && !Fits(edit, row))
            return new(row.Id, label, repeat, true, Reason: "Its set plan differs, so these set changes would land on a set with another job.", Week: day.Week, Workout: day.Name);
        var own = edit.Sets.Changed ? OwnProgression(edit, row) : [];
        if (own.Count > 0)
        {
            var target = Json.Read<List<SetPrescription>>(row.SetsJson)[own[0].Index];
            return new(row.Id, label, repeat, true, Change: $"Set {own[0].Index + 1} stays {Planned(target)}",
                Reason: "It plans its own reps, load or effort, so the program's progression is kept.", Week: day.Week, Workout: day.Name);
        }
        return new(row.Id, label, repeat, false, Change: Proposed(edit, row), Week: day.Week, Workout: day.Name);
    }

    /// The target's current value next to the one it would get.
    private static string? Proposed(PlanEdit edit, TemplateExercise row)
    {
        if (edit.Rest) return $"Rest {Seconds(row.RestSeconds)} → {Seconds(edit.Exercise.RestSeconds)}";
        if (edit.Note) return string.IsNullOrWhiteSpace(row.Note) ? "Adds the note" : string.IsNullOrWhiteSpace(edit.Exercise.Note) ? "Removes its note" : "Replaces its note";
        if (edit.Library) return $"{row.SourceName} → {edit.Exercise.NameSnapshot}";
        if (!edit.Sets.Changed) return null;
        var sets = Json.Read<List<SetPrescription>>(row.SetsJson);
        if (edit.Sets.Replace)
        {
            var replacement = (edit.Sets.AddedWarmups ?? []).Concat(edit.Sets.Appended).ToList();
            return sets.Count == 1 && replacement.Count == 1
                ? $"Replaces set 1 ({Planned(sets[0])} → {Planned(replacement[0])})"
                : $"Replaces {sets.Count} {(sets.Count == 1 ? "set" : "sets")} with {replacement.Count} {(replacement.Count == 1 ? "set" : "sets")}";
        }
        if (edit.Sets.Removed.Count > 0)
        {
            var removal = edit.Sets.Removed[0];
            return edit.Sets.Removed.Count == 1 && removal.Index < sets.Count
                ? $"Removes set {removal.Index + 1} ({Planned(sets[removal.Index])})"
                : $"Removes {edit.Sets.Removed.Count} sets";
        }
        if (edit.Sets.AddedWarmups is { Count: > 0 } warmups)
        {
            var detail = WarmupDetail(warmups[0]);
            return detail is null ? "Adds a warm-up set" : $"Adds a warm-up ({detail})";
        }
        if (edit.Sets.Appended.Count > 0) return $"Adds a set ({Planned(edit.Sets.Appended[0])})";
        var (index, patch) = edit.Sets.Patches.First();
        if (index >= sets.Count) return null;
        var after = ApplyPatchPreview(sets[index], patch);
        return $"Set {index + 1}: {Planned(sets[index])} → {Planned(after)}";
    }

    private static SetPrescription ApplyPatchPreview(SetPrescription set, JsonObject patch)
    {
        var patched = JsonSerializer.SerializeToNode(set, Json.Options)!.AsObject();
        foreach (var pair in patch) patched[pair.Key] = pair.Value?.DeepClone();
        return patched.Deserialize<SetPrescription>(Json.Options)!;
    }

    private static string Seconds(int? seconds) => seconds is { } value ? $"{value} sec" : "default";

    private static bool BlankJsonText(JsonNode? node)
        => node is null || (node is JsonValue value && value.TryGetValue<string>(out var text) && string.IsNullOrWhiteSpace(text));

    // Editing the exercise's rest timer updates every set prescription to match, so a set's rest
    // fields that only repeat that exercise-level rest are not a set change of their own.
    private static bool EchoesExerciseRest(PlanEdit edit, JsonObject fields)
        => edit.Rest && edit.Exercise.RestSeconds is int exerciseRest &&
            BlankJsonText(fields["restText"]) && fields["restSeconds"]?.GetValue<int?>() == exerciseRest;

    private static readonly HashSet<string> RestFields = ["restSeconds", "restText"];

    /// True when the sets changed in more than the rest the exercise-level rest edit already carries.
    private static bool SetsChangedBeyondRest(PlanEdit edit)
        => edit.Sets.Replace || edit.Sets.Removed.Count > 0 || edit.Sets.Appended.Count > 0 || edit.Sets.AddedWarmups is { Count: > 0 }
            || edit.Sets.Patches.Values.Any(patch => patch.Any(pair => !RestFields.Contains(pair.Key)) || !EchoesExerciseRest(edit, patch));

    private static string? WarmupDetail(SetPrescription set)
    {
        var reps = set.RepsText is { Length: > 0 } text ? text : set.RepMin is { } min ? (set.RepMax is { } max && max != min ? $"{min}–{max}" : $"{min}") : null;
        var load = string.IsNullOrWhiteSpace(set.LoadText) ? null : $"@ {set.LoadText}";
        if (reps is null && load is null) return null;
        if (reps is null) return load;
        return load is null ? $"{reps} reps" : $"{reps} reps {load}";
    }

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
        if (original.Sets.Replace)
        {
            var replacement = (original.Sets.AddedWarmups ?? []).Concat(original.Sets.Appended).ToList();
            var label = source.Count == 1 && replacement.Count == 1
                ? $"Replace set 1 ({Planned(source[0])} → {Planned(replacement[0])})"
                : $"Replace {source.Count} {(source.Count == 1 ? "set" : "sets")} with {replacement.Count} {(replacement.Count == 1 ? "set" : "sets")}";
            yield return ("replace", blank with { Sets = original.Sets }, label);
            yield break;
        }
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
            var becomingWarmup = PrescriptionDelta.IsBecomingWarmup(patch);
            foreach (var group in patch.GroupBy(p => p.Key switch {
                "restSeconds" or "restText" => "rest",
                "repMin" or "repMax" or "repsText" when !becomingWarmup => "reps",
                "loadText" when !becomingWarmup => "load",
                _ => "type"
            }))
            {
                var fields = new JsonObject();
                foreach (var pair in group) fields[pair.Key] = pair.Value?.DeepClone();
                if (group.Key == "rest" && EchoesExerciseRest(original, fields)) continue;
                var values = string.Join("–", group.Where(p => p.Value != null).Select(p => p.Value!.ToString()).Distinct());
                if (group.Key == "type") values = Planned(ApplyPatchPreview(source[position], fields)).Split(',')[0];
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
        var addedWarmups = original.Sets.AddedWarmups ?? [];
        for (var i = 0; i < addedWarmups.Count; i++)
        {
            var set = addedWarmups[i];
            var detail = WarmupDetail(set);
            var label = addedWarmups.Count == 1
                ? (detail is null ? "Add warm-up" : $"Add warm-up ({detail})")
                : (detail is null ? $"Add warm-up {i + 1}" : $"Add warm-up {i + 1} ({detail})");
            yield return ($"add-warmup/{i}", blank with { Sets = new([], [], [], [set]) }, label);
        }
        for (var i = 0; i < original.Sets.Appended.Count; i++)
        {
            var set = original.Sets.Appended[i];
            yield return ($"add/{i}", blank with { Sets = new([], [], [set]) },
                $"Add set {positions.Count + addedWarmups.Count + i + 1} ({Planned(set)})");
        }
    }
}
