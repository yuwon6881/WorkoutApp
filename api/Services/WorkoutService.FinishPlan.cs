using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// Scope is always "selected": the exact rows the preview offered. The movement-wide "block" and
/// "program" scopes were retired because they matched by name and could reach unrelated days.
public record FinishPlanUpdateInput(string Scope, string ChangesHash, int ProgramRevision, Dictionary<Guid, int> DayRevisions, Dictionary<string, List<Guid>>? Selected = null);
/// Change names the target's current and proposed value; Reason says why a skipped row is left alone.
public record FinishTarget(Guid Id, string Label, bool Repeat, bool Skipped, string? Change = null, string? Reason = null, int? Week = null, string? Workout = null);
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
    private sealed record FinishPlan(List<PlanEdit> Edits, TrainingProgram? Program, List<WorkoutTemplate> Days,
        List<TemplateExercise> Rows, FinishPlanPreview Preview, ProgramLockState Locks, Dictionary<string, PairReview> Pairs);

    public async Task<FinishPlanPreview> PreviewFinishPlan(Guid id, CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var session = await db.Workouts.SingleOrDefaultAsync(w => w.Id == id, ct);
        Validation.Require(session is { Active: true }, "This workout is no longer active.", 409);
        var plan = await ReadFinishPlan(session!, ct);
        await gate.Commit(ct);
        return plan.Preview;
    }

    /// `finished` is the plan as it stood when an already saved workout was finished; without it the workout is still open.
    private async Task<FinishPlan> ReadFinishPlan(WorkoutSession session, CancellationToken ct, PlanReviewSnapshot? finished = null)
    {
        var program = session.ProgramId is { } id ? await db.Programs.SingleOrDefaultAsync(p => p.Id == id, ct) : null;
        // A program that has since left the active slot has no upcoming workouts to update.
        if (finished is not null && program is not { Active: true }) program = null;
        var days = program is null ? [] : await db.Templates.Where(t => t.ProgramId == program.Id && !t.IsRestDay).ToListAsync(ct);
        var dayIds = days.Select(d => d.Id).ToList();
        var rows = await db.TemplateExercises.Where(e => dayIds.Contains(e.TemplateId)).ToListAsync(ct);
        // Days the run has already passed are history; a finished workout never rewrites them.
        var locks = program is null ? ProgramLockState.Unlocked : await ProgramLockState.Load(db, program.Id, ct);
        if (finished is not null) locks = locks.WithOpenDaysLocked();
        var (exercises, liveSets) = finished is null ? await OpenPlan(session, ct) : (
            finished.Exercises.Select(e => e.ToSessionExercise(session)).ToList(),
            finished.Exercises.SelectMany(e => e.SetIds.Select(set => (Exercise: e.Id, Set: set))).ToLookup(s => s.Exercise, s => s.Set));
        var outdated = SessionStartPlan.Read(session, []).Where(e => e.PlanEdited).Select(e => e.Id).ToHashSet();
        var edits = new List<PlanEdit>();
        foreach (var exercise in exercises.Where(e => e.SourceTemplateExerciseId is not null && e.BaselineJson.Length > 0 && !outdated.Contains(e.Id)))
        {
            var home = rows.SingleOrDefault(e => e.Id == exercise.SourceTemplateExerciseId);
            if (home is null) continue;
            var baseline = Json.Read<SessionExerciseBaseline>(exercise.BaselineJson);
            var before = Json.Read<List<SetPrescription>>(baseline.PrescriptionJson);
            var after = Json.Read<List<SetPrescription>>(exercise.PrescriptionJson);
            // Identical sets cannot be told apart by their values, so the set identities the
            // workout kept say which planned sets went or moved; older snapshots may lack them.
            var originalIds = baseline.PlannedSets.Select(s => s.SetId).ToList();
            var remaining = liveSets[exercise.Id].Select(id => (Guid?)id).ToList();
            var sets = PrescriptionDelta.BetweenByIds(before, after, originalIds, remaining, planned: true)
                ?? PrescriptionDelta.Between(before, after, planned: true);
            // An exercise archived since the finish can no longer be planned.
            var library = baseline.ExerciseId != exercise.ExerciseId && (finished is null || await catalog.IsActive(exercise.ExerciseId, ct));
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
        var options = Choices(edits, days, rows, locks, finished).Select(c => c.option).ToList();
        var pairReviews = ReviewPairs(exercises, days, rows, locks, outdated, skipUnchanged: finished is not null);
        var pairs = pairReviews.ToDictionary(p => p.Option.Key);
        foreach (var pair in pairReviews) options.Add(pair.Option);
        var affectedDays = new HashSet<Guid>(edits.Select(e => e.Day.Id));
        foreach (var pair in pairReviews) affectedDays.UnionWith(pair.Writes.Keys);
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
        return new(edits, program, days, rows, preview, locks, pairs);
    }

    private async Task<(List<SessionExercise> Exercises, ILookup<Guid, Guid> Sets)> OpenPlan(WorkoutSession session, CancellationToken ct)
    {
        var exercises = await db.SessionExercises.Where(e => e.SessionId == session.Id).OrderBy(e => e.Position).ToListAsync(ct);
        var exerciseIds = exercises.Select(e => e.Id).ToList();
        var sets = await db.Sets.Where(s => exerciseIds.Contains(s.SessionExerciseId)).OrderBy(s => s.Position)
            .Select(s => new { s.SessionExerciseId, s.Id }).ToListAsync(ct);
        return (exercises, sets.ToLookup(s => s.SessionExerciseId, s => s.Id));
    }

    private async Task<List<FinishPlanEditView>> ApplyFinishPlan(WorkoutSession session, FinishPlanUpdateInput input, CancellationToken ct,
        PlanReviewSnapshot? finished = null)
    {
        // Older clients and queued finishes may still carry a movement-wide "block" or "program"
        // scope. Those matched unrelated days by name, so the workout finishes and the program is
        // left as it is; failing the finish would strand a workout saved offline.
        Validation.Require(input.Scope is "block" or "program" or "selected", "Review the program changes again.");
        if (input.Scope != "selected") return [];
        var plan = await ReadFinishPlan(session, ct, finished);
        Validation.Require(plan.Preview.ChangesHash == input.ChangesHash && plan.Preview.ProgramRevision == input.ProgramRevision,
            "The workout or program changed. Review the program update again.", 409);
        Validation.Require(input.DayRevisions is not null && input.DayRevisions.Count == plan.Preview.DayRevisions.Count &&
            plan.Preview.DayRevisions.All(day => input.DayRevisions.TryGetValue(day.Key, out var revision) && revision == day.Value),
            "A program day changed. Review the program update again.", 409);
        var changed = new HashSet<Guid>();
        var ordered = Choices(plan.Edits, plan.Days, plan.Rows, plan.Locks, finished).ToList();
        var choices = ordered.ToDictionary(c => c.option.Key);
        var order = ordered.Select((c, i) => (c.option.Key, i)).ToDictionary(x => x.Key, x => x.i);
        // Group all selected parts per target row so every part checks against the row's original sets.
        var owner = new Dictionary<Guid, Guid>();
        var byExercise = new Dictionary<Guid, (SessionExercise Exercise, Dictionary<Guid, (TemplateExercise Row, List<PlanEdit> Parts)> Targets)>();
        var exerciseOrder = new List<Guid>();
        var pairedDays = new HashSet<Guid>();
        foreach (var (key, ids) in (input.Selected ?? []).OrderBy(pair => order.GetValueOrDefault(pair.Key, -1)))
        {
            if (key == "pairs" || key.StartsWith("pairs/", StringComparison.Ordinal))
            {
                Validation.Require(plan.Pairs.TryGetValue(key, out var pair) && ids != null && ids.All(id => pair.Writes.ContainsKey(id)), "Review the pairings again.", 409);
                foreach (var id in ids!.Distinct())
                {
                    ApplyPairWrites(plan.Rows.Where(r => r.TemplateId == id).ToList(), pair!.Writes[id]);
                    changed.Add(id);
                    pairedDays.Add(id);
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
                if (!byExercise.TryGetValue(edit.Exercise.Id, out var group))
                {
                    group = (edit.Exercise, new());
                    byExercise[edit.Exercise.Id] = group;
                    exerciseOrder.Add(edit.Exercise.Id);
                }
                if (!group.Targets.TryGetValue(row.Id, out var entry))
                    group.Targets[row.Id] = entry = (row, []);
                entry.Parts.Add(edit);
            }
        }
        var trackingModes = await CatalogService.TrackingModesFor(db,
            exerciseOrder.SelectMany(id => byExercise[id].Targets.Values.Select(entry =>
                entry.Parts.Any(p => p.Library) ? byExercise[id].Exercise.ExerciseId : entry.Row.ExerciseId)), ct);
        var updates = new List<FinishPlanEditView>();
        foreach (var exerciseId in exerciseOrder)
        {
            var (exercise, targets) = byExercise[exerciseId];
            var groups = new Dictionary<string, (List<string> Changes, int Count)>();
            var groupOrder = new List<string>();
            foreach (var (row, parts) in targets.Values)
            {
                var before = Json.Read<List<SetPrescription>>(row.SetsJson);
                var source = SourceSets(parts[0]);
                foreach (var part in parts.Where(p => p.Sets.Changed))
                    Validation.Require(part.Sets.Fits(source, before) && part.Sets.OwnProgression(source, before).Count == 0,
                        "These set changes conflict. Review the selected days.", 409);
                var targetExerciseId = parts.Any(p => p.Library) ? exercise.ExerciseId : row.ExerciseId;
                var applied = ApplyMergedPlanEdit(exercise, parts, row, before, source, targetExerciseId is { } tid && trackingModes.ContainsKey(tid));
                if (applied.Changes.Count == 0) continue;
                var signature = string.Join("\0", applied.Changes);
                if (!groups.TryGetValue(signature, out var existing))
                {
                    groups[signature] = (applied.Changes, 1);
                    groupOrder.Add(signature);
                }
                else groups[signature] = (existing.Changes, existing.Count + 1);
                changed.Add(row.TemplateId);
            }
            foreach (var signature in groupOrder)
                updates.Add(new(exercise.NameSnapshot, groups[signature].Changes, groups[signature].Count));
        }
        if (pairedDays.Count > 0)
            updates.Add(new("Supersets", ["Updated exercise pairings"], pairedDays.Count));
        foreach (var day in plan.Days.Where(d => changed.Contains(d.Id))) day.Revision++;
        if (changed.Count > 0 && plan.Program is not null) plan.Program.Revision++;
        return updates;
    }

    private static FinishPlanEditView ApplyMergedPlanEdit(
        SessionExercise exercise,
        List<PlanEdit> parts,
        TemplateExercise row,
        List<SetPrescription> before,
        List<SetPrescription> source,
        bool timed)
    {
        var library = parts.Any(p => p.Library) && (row.ExerciseId != exercise.ExerciseId || row.SourceName != exercise.NameSnapshot
            || row.SubstitutionsJson != exercise.SubstitutionsJson);
        var note = parts.Any(p => p.Note) && row.Note != exercise.Note;
        var rest = parts.Any(p => p.Rest) && row.RestSeconds != exercise.RestSeconds;
        if (library)
        {
            row.ExerciseId = exercise.ExerciseId;
            row.SourceName = exercise.NameSnapshot;
            row.DemoUrl = DemoLinks.ForName(Json.Read<Dictionary<string, string>>(row.DemoLinksJson), row.SourceName) ?? "";
            row.SubstitutionsJson = exercise.SubstitutionsJson;
        }
        var workingBefore = before;
        if (note) row.Note = exercise.Note;
        if (rest)
        {
            row.RestSeconds = exercise.RestSeconds;
            // Clear printed rest ranges so an explicit exercise rest equal to the old range's
            // midpoint is never overridden by minimal/maximal mode next session.
            if (exercise.RestSeconds is not null && workingBefore.Any(s => s.RestText is not null))
                workingBefore = workingBefore.Select(s => s.RestText is not null
                    ? s with { RestText = null, RestSource = "userEdited" } : s).ToList();
        }
        var setParts = parts.Where(p => p.Sets.Changed).Select(p => p.Sets).ToList();
        var after = setParts.Count > 0
            ? PrescriptionDelta.Apply(setParts, workingBefore, source, timed)
            : workingBefore;
        var prescriptionsChanged = !before.SequenceEqual(after);
        if (prescriptionsChanged) row.SetsJson = Json.Write(after);

        var changes = DescribeChanges(exercise, library, note, rest, prescriptionsChanged ? setParts : [], workingBefore,
            prescriptionsChanged && setParts.Count > 0 ? PrescriptionDelta.ChangedPatchCount(setParts, workingBefore, source) : 0);
        if (prescriptionsChanged && changes.Count == 0) changes.Add("Updated the set plan");
        return new(exercise.NameSnapshot, changes);
    }

    private static List<string> DescribeChanges(
        SessionExercise exercise, bool library, bool note, bool rest,
        List<PrescriptionDelta> setParts, List<SetPrescription> before, int patched)
    {
        var changes = new List<string>();
        if (library) changes.Add("Changed the linked exercise");
        if (note) changes.Add(string.IsNullOrWhiteSpace(exercise.Note) ? "Removed exercise notes" : "Updated exercise notes");
        if (rest) changes.Add(exercise.RestSeconds is { } seconds ? $"Set rest timer to {seconds} sec" : "Reset the rest timer to default");
        if (setParts.Any(p => p.Replace))
        {
            changes.Add("Replaced the set plan");
            return changes;
        }
        var removedIndices = setParts.SelectMany(p => p.Removed).Select(r => r.Index).Distinct().ToList();
        var warmups = removedIndices.Count(i => i < before.Count && before[i].Warmup);
        var removed = removedIndices.Count - warmups;
        if (warmups > 0) changes.Add($"Removed {warmups} warm-up {(warmups == 1 ? "set" : "sets")}");
        if (removed > 0) changes.Add($"Removed {removed} {(removed == 1 ? "set" : "sets")}");
        var addedWarmups = setParts.Sum(p => p.AddedWarmups?.Count ?? 0);
        if (addedWarmups > 0) changes.Add($"Added {addedWarmups} warm-up {(addedWarmups == 1 ? "set" : "sets")}");
        var added = setParts.Sum(p => p.Appended.Count);
        if (added > 0) changes.Add($"Added {added} {(added == 1 ? "set" : "sets")}");
        if (patched > 0) changes.Add($"Updated prescriptions for {patched} {(patched == 1 ? "set" : "sets")}");
        return changes;
    }

    private static FinishPlanEditView DescribeEdit(PlanEdit edit, bool library, bool note, bool rest,
        PrescriptionDelta? sets)
        => new(edit.Exercise.NameSnapshot, DescribeChanges(edit.Exercise, library, note, rest, sets is { Changed: true } ? [sets] : [], SourceSets(edit), sets?.Patches.Count ?? 0));
}
