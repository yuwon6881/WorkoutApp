using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed partial class WorkoutService
{
    private static bool Fits(PlanEdit edit, TemplateExercise row) => edit.Sets.Fits(
        Json.Read<List<SetPrescription>>(Json.Read<SessionExerciseBaseline>(edit.Exercise.BaselineJson).PrescriptionJson),
        Json.Read<List<SetPrescription>>(row.SetsJson));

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
        var source = Json.Read<List<SetPrescription>>(Json.Read<SessionExerciseBaseline>(original.Exercise.BaselineJson).PrescriptionJson);
        var positions = Enumerable.Range(0, source.Count).ToList();
        var removed = new List<int>();
        foreach (var removal in original.Sets.Removed)
        {
            removed.Add(positions[removal.Index]);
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
                var values = string.Join("–", group.Where(p => p.Value != null).Select(p => p.Value!.ToString()).Distinct());
                if (group.Key == "type")
                {
                    var updated = Json.Read<List<SetPrescription>>(original.Exercise.PrescriptionJson)[index];
                    values = updated.Warmup ? "warm-up" : string.IsNullOrWhiteSpace(updated.Notes) ? "working set" : updated.Notes;
                }
                if (group.Key == "rest" && fields["restSeconds"] != null) values = fields["restText"]?.ToString() ?? $"{fields["restSeconds"]} sec";
                yield return ($"set/{position}/{group.Key}", blank with { Sets = new([], new() { [position] = fields }, []) },
                    $"Set {position + 1} · {group.Key} · {(values.Length == 0 ? "reset" : values)}");
            }
        }
        foreach (var position in removed.OrderDescending())
        {
            var warm = source[position].Warmup;
            yield return ($"remove/{position}", blank with { Sets = new([new(position, warm)], [], []) },
                $"Remove {(warm ? "warm-up" : "working")} set at position {position + 1}");
        }
        for (var i = 0; i < original.Sets.Appended.Count; i++)
        {
            var set = original.Sets.Appended[i];
            yield return ($"add/{i}", blank with { Sets = new([], [], [set]) },
                $"Add {(set.Warmup ? "warm-up" : "working")} set {positions.Count + i + 1}");
        }
    }

    private static IEnumerable<(PlanEdit edit, FinishOption option)> Choices(List<PlanEdit> edits,
        List<WorkoutTemplate> days, List<TemplateExercise> rows, ProgramLockState locks)
    {
        var byDay = rows.ToLookup(r => r.TemplateId);
        foreach (var original in edits)
        {
            var home = original.Home;
            var source = original.Day;
            foreach (var (field, edit, description) in Parts(original))
            {
                var targets = new List<FinishTarget>();
                foreach (var day in days.OrderBy(d => d.Week).ThenBy(d => d.Position).ThenBy(d => d.Id))
                {
                    if (day.Week < source.Week || day.Week == source.Week && day.Position <= source.Position || locks.IsLocked(day)) continue;
                    bool same = !string.IsNullOrWhiteSpace(source.RepeatGroup) && source.RepeatGroup == day.RepeatGroup;
                    var specific = edit.Sets.Changed || edit.Rest;
                    if (specific && !same && !string.IsNullOrWhiteSpace(source.RepeatGroup) && !string.IsNullOrWhiteSpace(day.RepeatGroup)) continue;
                    bool Role(TemplateExercise r) => !string.IsNullOrWhiteSpace(home.RepeatRole) && r.RepeatRole == home.RepeatRole;
                    var slots = byDay[day.Id];
                    var unique = same && slots.Count(Role) == 1 && byDay[source.Id].Count(Role) == 1;
                    var label = $"Week {day.Week} · {day.Name}";
                    if (same && !slots.Any(Role)) targets.Add(new(day.Id, label + " · no matching role", false, true));
                    foreach (var row in slots.OrderBy(r => r.Position))
                    {
                        if (specific && same && !string.IsNullOrWhiteSpace(home.RepeatRole) && !string.IsNullOrWhiteSpace(row.RepeatRole) && !Role(row)) continue;
                        var repeat = unique && Role(row);
                        if (!repeat && ImportValidation.MovementKey(row.SourceName, row.Id) != ImportValidation.MovementKey(home.SourceName, home.Id)) continue;
                        var skip = edit.Sets.Changed && !Fits(edit, row);
                        targets.Add(new(row.Id, $"{label} · {row.SourceName} (slot {slots.OrderBy(r => r.Position).ToList().IndexOf(row) + 1})"
                            + (skip ? " · set plan differs" : ""), repeat, skip));
                    }
                }
                yield return (edit, new($"{home.Id}/{field}", home.SourceName + (string.IsNullOrWhiteSpace(home.RepeatRole) ? "" : $" ({home.RepeatRole})") + " · " + description, targets));
            }
        }
    }
}
