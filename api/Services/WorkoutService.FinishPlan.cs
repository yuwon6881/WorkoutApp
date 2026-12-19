using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// Scope is always "selected": the exact rows the preview offered. The movement-wide "block" and
/// "program" scopes were retired because they matched by name and could reach unrelated days.
public record FinishPlanUpdateInput(string Scope, string ChangesHash, int ProgramRevision, Dictionary<Guid, int> DayRevisions, Dictionary<string, List<Guid>>? Selected = null);
/// Change names the target's current and proposed value; Reason says why a skipped row is left alone.
public record FinishTarget(Guid Id, string Label, bool Repeat, bool Skipped, string? Change = null, string? Reason = null);
/// Source names the workout the change came from; Excluded names same-movement rows left out, and why.
public record FinishOption(string Key, string Label, List<FinishTarget> Targets, string? Source = null, List<string>? Excluded = null);
public record FinishPlanCounts(int Block, int Program);
public record FinishPlanEditView(string Name, List<string> Changes, int? Occurrences = null);
public record FinishPlanPreview(List<FinishPlanEditView> Edits, FinishPlanCounts Counts, List<string> Changes,
    string ChangesHash, int ProgramRevision, Dictionary<Guid, int> DayRevisions, List<FinishOption>? Options = null);

public sealed partial class WorkoutService
{
    private sealed record PlanEdit(SessionExercise Exercise, TemplateExercise Home, WorkoutTemplate Day,
        PrescriptionDelta Sets, bool Library, bool Note, bool Rest);
    private sealed record FinishPlan(List<PlanEdit> Edits, List<WorkoutTemplate> Days, List<TemplateExercise> Rows,
        FinishPlanPreview Preview, ProgramLockState Locks, PairReview? Pairs);

    public async Task<FinishPlanPreview> PreviewFinishPlan(Guid id, CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var session = await db.Workouts.SingleOrDefaultAsync(w => w.Id == id, ct);
        Validation.Require(session is { Active: true }, "This workout is no longer active.", 409);
        var plan = await ReadFinishPlan(session!, ct);
        await gate.Commit(ct);
        return plan.Preview;
    }

    /// The planned sets the workout removed, in removal order, when the surviving set identities
    /// say exactly which ones: each original survivor still in order and any new set after them.
    /// Otherwise null, and positions are inferred only where that is unambiguous.
    internal static Queue<int>? KnownRemovals(IReadOnlyList<Guid?> originalIds, IReadOnlyList<Guid?> remaining)
    {
        if (originalIds.Count == 0 || originalIds.Any(id => id is null)) return null;
        var survivors = remaining.Where(originalIds.Contains).ToList();
        var additions = remaining.Count - survivors.Count;
        if (!originalIds.Where(survivors.Contains).SequenceEqual(survivors)) return null;
        if (!remaining.Take(survivors.Count).SequenceEqual(survivors)) return null;
        if (survivors.Count == originalIds.Count) return additions >= 0 ? new() : null;
        return new(Enumerable.Range(0, originalIds.Count).Where(i => !survivors.Contains(originalIds[i])).Reverse());
    }

    private async Task<FinishPlan> ReadFinishPlan(WorkoutSession session, CancellationToken ct)
    {
        var program = session.ProgramId is { } id ? await db.Programs.SingleOrDefaultAsync(p => p.Id == id, ct) : null;
        var days = program is null ? [] : await db.Templates.Where(t => t.ProgramId == program.Id && !t.IsRestDay).ToListAsync(ct);
        var dayIds = days.Select(d => d.Id).ToList();
        var rows = await db.TemplateExercises.Where(e => dayIds.Contains(e.TemplateId)).ToListAsync(ct);
        // Days the run has already passed are history; a finished workout never rewrites them.
        var locks = program is null ? ProgramLockState.Unlocked : await ProgramLockState.Load(db, program.Id, ct);
        var exercises = await db.SessionExercises.Where(e => e.SessionId == session.Id).OrderBy(e => e.Position).ToListAsync(ct);
        var exerciseIds = exercises.Select(e => e.Id).ToList();
        var liveSets = (await db.Sets.Where(s => exerciseIds.Contains(s.SessionExerciseId)).OrderBy(s => s.Position)
            .Select(s => new { s.SessionExerciseId, s.Id }).ToListAsync(ct)).ToLookup(s => s.SessionExerciseId, s => s.Id);
        var edits = new List<PlanEdit>();
        foreach (var exercise in exercises.Where(e => e.SourceTemplateExerciseId is not null && e.BaselineJson.Length > 0))
        {
            var home = rows.SingleOrDefault(e => e.Id == exercise.SourceTemplateExerciseId);
            if (home is null) continue;
            var baseline = Json.Read<SessionExerciseBaseline>(exercise.BaselineJson);
            var before = Json.Read<List<SetPrescription>>(baseline.PrescriptionJson);
            var after = Json.Read<List<SetPrescription>>(exercise.PrescriptionJson);
            // Identical sets cannot be told apart by their values, so the set identities the
            // workout kept say which planned sets went; older snapshots may lack them.
            var originalIds = baseline.PlannedSets.Select(s => s.SetId).ToList();
            var remaining = liveSets[exercise.Id].Select(id => (Guid?)id).ToList();
            var removals = originalIds.Count == before.Count && remaining.Count == after.Count ? KnownRemovals(originalIds, remaining) : null;
            var sets = PrescriptionDelta.Between(before, after, planned: true, knownRemovals: removals);
            var library = baseline.ExerciseId != exercise.ExerciseId;
            var note = baseline.Note != exercise.Note;
            var rest = baseline.RestSeconds != exercise.RestSeconds;
            if (library || note || rest || sets.Changed)
                edits.Add(new(exercise, home, days.Single(d => d.Id == home.TemplateId), sets, library, note, rest));
        }
        var changes = new HashSet<string>();
        foreach (var edit in edits)
        {
            if (edit.Library) changes.Add("library exercise");
            if (edit.Note) changes.Add("notes");
            if (edit.Rest) changes.Add("rest timer");
            if (SetsChangedBeyondRest(edit)) changes.Add("sets and set types");
        }
        var hash = Fingerprint(edits.Select(e => new { SessionExerciseId = e.Exercise.Id, HomeId = e.Home.Id, e.Exercise.ExerciseId,
            e.Exercise.NameSnapshot, e.Exercise.Note, e.Exercise.RestSeconds, e.Exercise.PrescriptionJson }).ToList());
        var options = Choices(edits, days, rows, locks).Select(c => c.option).ToList();
        var pairs = ReviewPairs(exercises, days, rows, locks);
        if (pairs != null) options.Add(pairs.Option);
        var affectedDays = new HashSet<Guid>(edits.Select(e => e.Day.Id));
        if (pairs != null) affectedDays.UnionWith(pairs.Writes.Keys);
        var targetIds = options.SelectMany(o => o.Targets).Select(t => t.Id).ToHashSet();
        affectedDays.UnionWith(rows.Where(r => targetIds.Contains(r.Id)).Select(r => r.TemplateId));
        // Counts are the rows the review can actually reach, for the summary line.
        var reachable = rows.Where(r => options.SelectMany(o => o.Targets).Any(t => t.Id == r.Id && !t.Skipped)).ToList();
        var blockOf = days.ToDictionary(d => d.Id, d => d.Block);
        var counts = new FinishPlanCounts(
            reachable.Count(r => edits.Any(e => blockOf[r.TemplateId] == e.Day.Block)), reachable.Count);
        hash = Fingerprint(new { hash, options });
        var preview = new FinishPlanPreview(edits.Select(e => DescribeEdit(e, e.Library, e.Note, e.Rest, e.Sets)).ToList(),
            counts, changes.ToList(), hash, program?.Revision ?? 0,
            days.Where(d => affectedDays.Contains(d.Id)).ToDictionary(d => d.Id, d => d.Revision), options);
        return new(edits, days, rows, preview, locks, pairs);
    }

    private async Task<List<FinishPlanEditView>> ApplyFinishPlan(WorkoutSession session, FinishPlanUpdateInput input, CancellationToken ct)
    {
        // Older clients and queued finishes may still carry a movement-wide "block" or "program"
        // scope. Those matched unrelated days by name, so the workout finishes and the program is
        // left as it is; failing the finish would strand a workout saved offline.
        Validation.Require(input.Scope is "block" or "program" or "selected", "Review the program changes again.");
        if (input.Scope != "selected") return [];
        var plan = await ReadFinishPlan(session, ct);
        Validation.Require(plan.Preview.ChangesHash == input.ChangesHash && plan.Preview.ProgramRevision == input.ProgramRevision,
            "The workout or program changed. Review the program update again.", 409);
        Validation.Require(input.DayRevisions is not null && input.DayRevisions.Count == plan.Preview.DayRevisions.Count &&
            plan.Preview.DayRevisions.All(day => input.DayRevisions.TryGetValue(day.Key, out var revision) && revision == day.Value),
            "A program day changed. Review the program update again.", 409);
        var changed = new HashSet<Guid>();
        var ordered = Choices(plan.Edits, plan.Days, plan.Rows, plan.Locks).ToList();
        var choices = ordered.ToDictionary(c => c.option.Key);
        var order = ordered.Select((c, i) => (c.option.Key, i)).ToDictionary(x => x.Key, x => x.i);
        var reached = new List<(PlanEdit edit, List<TemplateExercise> rows)>();
        // Each target row may take changes from one changed exercise only; two would overwrite each other.
        var owner = new Dictionary<Guid, Guid>();
        foreach (var (key, ids) in (input.Selected ?? []).OrderBy(pair => order.GetValueOrDefault(pair.Key, -1)))
        {
            if (key == "pairs")
            {
                Validation.Require(ids != null && ids.All(id => plan.Pairs?.Writes.ContainsKey(id) == true), "Review the pairings again.", 409);
                foreach (var id in ids!.Distinct())
                {
                    var writes = plan.Pairs!.Writes[id];
                    foreach (var row in plan.Rows.Where(r => writes.ContainsKey(r.Id))) row.SequenceGroup = writes[row.Id];
                    changed.Add(id);
                }
                continue;
            }
            Validation.Require(choices.ContainsKey(key), "Review the changed workout again.", 409);
            var (edit, option) = choices[key];
            Validation.Require(ids != null && ids.All(id => option.Targets.Any(t => t.Id == id && !t.Skipped)),
                "Review the selected days again.", 409);
            var selectedRows = plan.Rows.Where(r => ids!.Contains(r.Id)).ToList();
            foreach (var row in selectedRows)
            {
                var first = owner.TryAdd(row.Id, edit.Exercise.Id) || owner[row.Id] == edit.Exercise.Id;
                Validation.Require(first, $"Two changed exercises would both update {row.SourceName} in the same workout. Choose one of them for that day.", 409);
            }
            reached.Add((edit, selectedRows));
        }
        var trackingModes = await CatalogService.TrackingModesFor(db,
            reached.SelectMany(item => item.rows.Select(row => item.edit.Library ? item.edit.Exercise.ExerciseId : row.ExerciseId)), ct);
        var updates = new List<FinishPlanEditView>();
        foreach (var (edit, rows) in reached)
        {
            var details = new HashSet<string>();
            var occurrences = 0;
            foreach (var row in rows)
            {
                var exerciseId = edit.Library ? edit.Exercise.ExerciseId : row.ExerciseId;
                if (edit.Sets.Changed)
                    Validation.Require(Fits(edit, row) && OwnProgression(edit, row).Count == 0, "These set changes conflict. Review the selected days.", 409);
                var applied = ApplyPlanEdit(edit, row, exerciseId is { } id && trackingModes.ContainsKey(id));
                if (applied.Changes.Count == 0) continue;
                details.UnionWith(applied.Changes);
                occurrences++;
                changed.Add(row.TemplateId);
            }
            if (occurrences > 0) updates.Add(new(edit.Exercise.NameSnapshot, details.ToList(), occurrences));
        }
        if (input.Selected?.GetValueOrDefault("pairs") is { Count: > 0 } paired)
            updates.Add(new("Supersets", ["Updated exercise pairings"], paired.Distinct().Count()));
        foreach (var day in plan.Days.Where(d => changed.Contains(d.Id))) day.Revision++;
        return updates;
    }

    private static FinishPlanEditView ApplyPlanEdit(PlanEdit edit, TemplateExercise row, bool timed)
    {
        var library = edit.Library && (row.ExerciseId != edit.Exercise.ExerciseId || row.SourceName != edit.Exercise.NameSnapshot
            || row.SubstitutionsJson != edit.Exercise.SubstitutionsJson);
        var note = edit.Note && row.Note != edit.Exercise.Note;
        var rest = edit.Rest && row.RestSeconds != edit.Exercise.RestSeconds;
        if (library)
        {
            row.ExerciseId = edit.Exercise.ExerciseId;
            row.SourceName = edit.Exercise.NameSnapshot;
            row.DemoUrl = ImportDemoLinks.ForName(Json.Read<Dictionary<string, string>>(row.DemoLinksJson), row.SourceName) ?? "";
            row.SubstitutionsJson = edit.Exercise.SubstitutionsJson;
        }
        if (note) row.Note = edit.Exercise.Note;
        if (rest)
        {
            row.RestSeconds = edit.Exercise.RestSeconds;
            // Clear printed rest ranges so an explicit exercise rest equal to the old range's
            // midpoint is never overridden by minimal/maximal mode next session.
            if (edit.Exercise.RestSeconds is not null)
            {
                var sets = Json.Read<List<SetPrescription>>(row.SetsJson);
                if (sets.Any(s => s.RestText is not null))
                    row.SetsJson = Json.Write(sets.Select(s => s.RestText is not null
                        ? s with { RestText = null, RestSource = "userEdited" } : s).ToList());
            }
        }
        PrescriptionDelta? applied = null;
        var prescriptionsChanged = false;
        if (edit.Sets.Changed)
        {
            var before = Json.Read<List<SetPrescription>>(row.SetsJson);
            var after = Fits(edit, row) ? edit.Sets.Apply(before, timed, SourceSets(edit)) : before;
            applied = PrescriptionDelta.Between(before, after, planned: true);
            prescriptionsChanged = !before.SequenceEqual(after);
            if (prescriptionsChanged) row.SetsJson = Json.Write(after);
        }
        var details = DescribeEdit(edit, library, note, rest, applied);
        if (prescriptionsChanged && applied is { Changed: false }) details.Changes.Add("Updated the set plan");
        return details;
    }

    private static FinishPlanEditView DescribeEdit(PlanEdit edit, bool library, bool note, bool rest,
        PrescriptionDelta? sets)
    {
        var changes = new List<string>();
        if (library) changes.Add("Changed the linked exercise");
        if (note) changes.Add(string.IsNullOrWhiteSpace(edit.Exercise.Note) ? "Removed exercise notes" : "Updated exercise notes");
        if (rest) changes.Add(edit.Exercise.RestSeconds is { } seconds ? $"Set rest timer to {seconds} sec" : "Reset the rest timer to default");
        var warmups = sets?.Removed.Count(set => set.Warmup) ?? 0;
        var removed = (sets?.Removed.Count ?? 0) - warmups;
        if (warmups > 0) changes.Add($"Removed {warmups} warm-up {(warmups == 1 ? "set" : "sets")}");
        if (removed > 0) changes.Add($"Removed {removed} {(removed == 1 ? "set" : "sets")}");
        var added = sets?.Appended.Count ?? 0;
        var types = sets?.Patches.Count ?? 0;
        if (added > 0) changes.Add($"Added {added} {(added == 1 ? "set" : "sets")}");
        if (types > 0) changes.Add($"Updated prescriptions for {types} {(types == 1 ? "set" : "sets")}");
        return new(edit.Exercise.NameSnapshot, changes);
    }
}
