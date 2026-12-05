using Workout.Api.Data;

namespace Workout.Api.Services;

public sealed partial class WorkoutService
{
    private sealed record PairReview(FinishOption Option, Dictionary<Guid, Dictionary<Guid, string>> Writes);

    // Pairing is one day-level choice. Never carry a group letter into an unrelated superset.
    private static PairReview? ReviewPairs(List<SessionExercise> exercises, List<WorkoutTemplate> days,
        List<TemplateExercise> rows, ProgramLockState locks)
    {
        static string Group(string? value) => new string((value ?? "").Trim().TakeWhile(char.IsAsciiLetter).ToArray()).ToUpperInvariant();
        var changed = exercises.Where(e => e.BaselineJson.Length > 0 &&
            Json.Read<SessionExerciseBaseline>(e.BaselineJson).SequenceGroup != e.SequenceGroup).ToList();
        if (changed.Count == 0) return null;
        var groups = changed.SelectMany(e => new[] { Group(e.SequenceGroup), Group(Json.Read<SessionExerciseBaseline>(e.BaselineJson).SequenceGroup) })
            .Where(g => g.Length > 0).ToHashSet();
        var members = exercises.Where(e => changed.Contains(e) || groups.Contains(Group(e.SequenceGroup))).ToList();
        var source = members.Select(e => rows.SingleOrDefault(r => r.Id == e.SourceTemplateExerciseId)).ToList();
        if (source.Any(r => r == null)) return null;
        var home = days.Single(d => d.Id == source[0]!.TemplateId);
        var targets = new List<FinishTarget>();
        var writes = new Dictionary<Guid, Dictionary<Guid, string>>();
        foreach (var day in days.OrderBy(d => d.Week).ThenBy(d => d.Position))
        {
            if (day.Week < home.Week || day.Week == home.Week && day.Position <= home.Position || locks.IsLocked(day)) continue;
            var same = !string.IsNullOrWhiteSpace(home.RepeatGroup) && home.RepeatGroup == day.RepeatGroup;
            // A different linked workout day is never paired by movement name: the same rule as every other finish change.
            if (!same && !string.IsNullOrWhiteSpace(home.RepeatGroup) && !string.IsNullOrWhiteSpace(day.RepeatGroup)) continue;
            var slots = rows.Where(r => r.TemplateId == day.Id).ToList();
            var mapped = new Dictionary<Guid, string>();
            var labels = new List<string>();
            var repeat = same;
            for (var i = 0; i < members.Count; i++)
            {
                var from = source[i]!;
                var linked = same && !string.IsNullOrWhiteSpace(from.RepeatRole)
                    && rows.Count(r => r.TemplateId == home.Id && r.RepeatRole == from.RepeatRole) == 1;
                repeat &= linked;
                var matches = slots.Where(r => linked ? r.RepeatRole == from.RepeatRole :
                    ImportValidation.MovementKey(r.SourceName, r.Id) == ImportValidation.MovementKey(from.SourceName, from.Id)).ToList();
                if (matches.Count != 1 || !mapped.TryAdd(matches[0].Id, members[i].SequenceGroup)) break;
                labels.Add(matches[0].SourceName + $" ({matches[0].RepeatRole ?? ("slot " + (matches[0].Position + 1))}) → " + (Group(members[i].SequenceGroup) == "" ? "unpaired" : members[i].SequenceGroup));
            }
            var occupied = slots.Where(r => mapped.ContainsKey(r.Id)).Select(r => Group(r.SequenceGroup))
                .Concat(mapped.Values.Select(Group)).Where(g => g.Length > 0).ToHashSet();
            var skip = mapped.Count != members.Count || slots.Any(r => !mapped.ContainsKey(r.Id) && occupied.Contains(Group(r.SequenceGroup)));
            if (skip && !same) continue;
            if (!skip) writes.Add(day.Id, mapped);
            targets.Add(new(day.Id, $"Week {day.Week} · {day.Name} · " + (skip ? "ambiguous or conflicting pairing" : string.Join(", ", labels)), repeat, skip));
        }
        return new(new("pairs", "Superset changes", targets), writes);
    }
}
