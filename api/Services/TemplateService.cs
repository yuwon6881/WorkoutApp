using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public record TemplateExerciseInput(Guid? ExerciseId, string SourceName, string? Note, List<SetPrescription> Sets,
    string? SequenceGroup = null, List<string>? Substitutions = null, int? SourcePage = null, Guid? SlotKey = null,
    int? RestSeconds = null, string? DemoUrl = null, Dictionary<string, string>? DemoLinks = null, string? RepeatRole = null);
public record TemplateInput(string Name, string? Focus, string? Note, List<TemplateExerciseInput> Exercises, int? Revision, Guid? IdempotencyId,
    string? Block = null, string? Phase = null, int PhaseWeek = 1, bool IsRestDay = false,
    /// A program day's repeat group. Null keeps the stored group (older clients omit it); empty clears it.
    string? RepeatGroup = null);
public record TemplateExerciseView(Guid Id, Guid? ExerciseId, string SourceName, string Name, string Note, int Position, List<SetPrescription> Sets,
    string SequenceGroup = "", List<string>? Substitutions = null, string LoadModel = LoadModels.External, int? SourcePage = null, Guid? SlotKey = null,
    bool CanRestore = false, bool IsModified = false, int? RestSeconds = null, string? DemoUrl = null,
    Dictionary<string, string>? DemoLinks = null, string? RepeatRole = null);
public record TemplateView(Guid Id, Guid? ProgramId, string Name, string Focus, string Note, int Week, int Position, int Revision, List<TemplateExerciseView> Exercises,
    string Block = "", string Phase = "", int PhaseWeek = 1, bool IsRestDay = false, int? SourcePage = null, Guid? PhaseId = null,
    bool CanRestore = false, bool IsLegacyBaseline = false, bool Active = false, DateTime? ActiveCompletedAt = null, string? RepeatGroup = null);
public static class SubstitutionScope
{
    public const string Slot = "slot";
    public const string Phase = "phase";
}
public record TemplateSubstitutionInput(Guid? TemplateExerciseId, Guid? SlotKey, Guid? ReplacementExerciseId, string ReplacementName,
    string Scope = "slot", int? Revision = null, Guid? IdempotencyId = null);
public record SubstitutionAffectedSlot(Guid TemplateId, Guid TemplateExerciseId, Guid SlotKey, int Week, string WorkoutName);
public record TemplateSubstitutionResult(TemplateView Template, string Scope, List<SubstitutionAffectedSlot> AffectedSlots,
    Guid? ReplacementExerciseId = null, string ReplacementName = "");

public sealed partial class TemplateService(AppDb db, CatalogService catalog)
{
    public async Task<List<TemplateView>> List(Guid? programId, bool standaloneOnly, CancellationToken ct)
    {
        var query = db.Templates.AsNoTracking().AsQueryable();
        if (standaloneOnly) query = query.Where(t => t.ProgramId == null);
        else if (programId != null) query = query.Where(t => t.ProgramId == programId);
        var templates = await query.OrderBy(t => t.Week).ThenBy(t => t.Position).ThenBy(t => t.Created).ToListAsync(ct);
        return await Views(templates, ct);
    }

    public async Task<TemplateView> Get(Guid id, CancellationToken ct)
    {
        var template = await db.Templates.AsNoTracking().SingleOrDefaultAsync(t => t.Id == id, ct);
        Validation.Require(template != null, "That workout no longer exists.", 404);
        return (await Views([template!], ct)).Single();
    }

    public async Task<List<TemplateView>> Views(List<WorkoutTemplate> templates, CancellationToken ct)
    {
        var ids = templates.Select(t => t.Id).ToList();
        var rows = await db.TemplateExercises.AsNoTracking().Where(e => ids.Contains(e.TemplateId)).OrderBy(e => e.Position).ToListAsync(ct);
        var names = await CatalogNames(rows.Select(r => r.ExerciseId), ct);
        var models = await catalog.LoadModelsFor(rows.Select(r => r.ExerciseId), ct);
        return templates.Select(t =>
        {
            TemplateBaseline? baseline = null;
            if (!string.IsNullOrEmpty(t.BaselineJson))
            {
                try { baseline = Json.Read<TemplateBaseline>(t.BaselineJson); } catch { }
            }
            var baselineBySlot = baseline?.Exercises.ToDictionary(e => e.SlotKey) ?? [];
            var isLegacy = baseline?.IsLegacy ?? false;

            var exerciseViews = rows.Where(e => e.TemplateId == t.Id).Select(e =>
            {
                var resolvedName = e.ExerciseId is { } id && names.TryGetValue(id, out var name) ? name : e.SourceName;
                var model = e.ExerciseId is { } modelId && models.TryGetValue(modelId, out var m) ? m : LoadModels.External;
                var bEx = baselineBySlot.GetValueOrDefault(e.SlotKey);
                var isModified = bEx != null && (bEx.ExerciseId != e.ExerciseId || bEx.SourceName != e.SourceName || bEx.SetsJson != e.SetsJson || bEx.RestSeconds != e.RestSeconds);
                var canRestore = bEx != null && isModified;
                return new TemplateExerciseView(e.Id, e.ExerciseId, e.SourceName, resolvedName, e.Note, e.Position,
                    Json.Read<List<SetPrescription>>(e.SetsJson), e.SequenceGroup, Json.Read<List<string>>(e.SubstitutionsJson),
                    model, e.SourcePage, e.SlotKey, canRestore, isModified, e.RestSeconds, e.DemoUrl is { Length: > 0 } demo ? demo : null,
                    Json.Read<Dictionary<string, string>>(e.DemoLinksJson), e.RepeatRole);
            }).ToList();

            var templateModified = baseline != null && (
                baseline.Name != t.Name || baseline.Focus != t.Focus || baseline.Note != t.Note ||
                exerciseViews.Any(ev => ev.IsModified) || exerciseViews.Count != baseline.Exercises.Count);
            var canRestoreTemplate = baseline != null && templateModified;

            return new TemplateView(t.Id, t.ProgramId, t.Name, t.Focus, t.Note, t.Week, t.Position, t.Revision,
                exerciseViews, t.Block, t.Phase, t.PhaseWeek, t.IsRestDay, t.SourcePage, t.ProgramPhaseId,
                canRestoreTemplate, isLegacy, t.Active, t.ActiveCompletedAt, t.RepeatGroup);
        }).ToList();
    }

    public async Task<Dictionary<Guid, string>> CatalogNames(IEnumerable<Guid?> ids, CancellationToken ct)
    {
        var wanted = ids.Where(i => i != null).Select(i => i!.Value).Distinct().ToList();
        if (wanted.Count == 0) return [];
        var shared = await CatalogMetadata.Read(db, ct);
        var names = new Dictionary<Guid, string>();
        var missing = new List<Guid>();
        foreach (var id in wanted)
        {
            if (shared.TryGetValue(id, out var seed)) names[id] = seed.Name;
            else missing.Add(id);
        }
        if (missing.Count == 0) return names;
        var custom = await db.CustomExercises.AsNoTracking().Where(x => missing.Contains(x.Id))
            .Select(x => new { x.Id, x.Name, x.Archived }).ToListAsync(ct);
        // Archived custom identities remain attached to existing templates. Keep the original
        // prescription usable, while making the replacement decision visible in the picker.
        foreach (var row in custom) names[row.Id] = row.Archived ? $"{row.Name} (deleted)" : row.Name;
        return names;
    }

    public async Task<TemplateView> Create(TemplateInput input, Guid? programId, int week, int position, CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var requestHash = input.IdempotencyId.HasValue ? TemplateCreateHash(input, programId, week, position) : null;
        if (input.IdempotencyId is { } mutationId)
        {
            var replayId = await ReplayTemplateCreate(mutationId, requestHash!, ct);
            if (replayId is { } savedId)
            {
                await gate.Commit(ct);
                return await Get(savedId, ct);
            }
        }

        await ValidateInput(input, ct);
        var template = new WorkoutTemplate
        {
            UserId = db.CurrentUser!.Value, ProgramId = programId, Name = input.Name.Trim(),
            Focus = input.Focus?.Trim() ?? "", Note = input.Note?.Trim() ?? "", Week = week, Position = position,
            Block = input.Block?.Trim() ?? "", Phase = input.Phase?.Trim() ?? "", PhaseWeek = input.PhaseWeek, IsRestDay = input.IsRestDay
        };
        db.Templates.Add(template);
        AddExercises(template.Id, input.Exercises);
        template.BaselineJson = CreateTemplateBaseline(template, db.TemplateExercises.Local.Where(e => e.TemplateId == template.Id));
        if (input.IdempotencyId is { } receiptId)
            RecordTemplateCreate(receiptId, template.Id, requestHash!);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return await Get(template.Id, ct);
    }

    public async Task<TemplateView> Update(Guid id, TemplateInput input, CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var template = await db.Templates.SingleOrDefaultAsync(t => t.Id == id, ct);
        Validation.Require(template != null, "That workout no longer exists.", 404);
        Validation.Require(input.Revision.HasValue, "The workout revision is required.");
        RequireFresh(input.Revision, template!.Revision);
        RequireEditable(await ProgramLockState.ForTemplate(db, template, ct), template);
        var existing = await db.TemplateExercises.Where(e => e.TemplateId == id).OrderBy(e => e.Position).ToListAsync(ct);
        await ValidateInput(input, ct, existing: existing);
        if (template.ProgramId is { } programId)
        {
            Validation.Require(template.Block == (input.Block?.Trim() ?? "") &&
                template.Phase == (input.Phase?.Trim() ?? "") && template.PhaseWeek == input.PhaseWeek &&
                template.IsRestDay == input.IsRestDay, "Change a program day's placement or kind in the program editor.", 409);
            var group = input.RepeatGroup is null ? template.RepeatGroup : RepeatLinks.Clean(input.RepeatGroup);
            var siblings = await db.Templates.Where(t => t.ProgramId == programId && t.Id != id && !t.IsRestDay).ToListAsync(ct);
            var siblingIds = siblings.Select(t => t.Id).ToList();
            var siblingRows = (await db.TemplateExercises.Where(r => siblingIds.Contains(r.TemplateId)).ToListAsync(ct)).ToLookup(r => r.TemplateId);
            RepeatLinkRules.Require(
                siblings.Select(t => RepeatLinkRules.Day(new WorkoutTemplateSnapshot(t.Week, t.Name, t.RepeatGroup,
                    siblingRows[t.Id].Select(r => new RepeatLinks.Row(r.RepeatRole, ImportValidation.MovementKey(r.SourceName, r.Id))).ToList())))
                    .Append(RepeatLinkRules.Day(template.Week, input.Name, group, input.Exercises)),
                [(group, input.Exercises.Select(e => e.RepeatRole))]);
            template.RepeatGroup = group;
            await AdvanceProgramRevision(programId, ct);
        }
        template.Name = input.Name.Trim(); template.Focus = input.Focus?.Trim() ?? ""; template.Note = input.Note?.Trim() ?? "";
        template.Block = input.Block?.Trim() ?? ""; template.Phase = input.Phase?.Trim() ?? ""; template.PhaseWeek = input.PhaseWeek; template.IsRestDay = input.IsRestDay;
        template.Revision++;
        EnsureBaseline(template!, existing);
        SyncExercises(id, existing, input.Exercises);
        await Receipt(input.IdempotencyId, ct);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return await Get(id, ct);
    }

    private async Task AdvanceProgramRevision(Guid? programId, CancellationToken ct)
    {
        if (programId is not { } id) return;
        var program = await db.Programs.SingleAsync(p => p.Id == id, ct);
        program.Revision++;
    }

    /// Slot keys preserve identity when inserted or reordered exercises take an existing position.
    public void SyncExercises(Guid id, List<TemplateExercise> existing, List<TemplateExerciseInput> exercises)
    {
        foreach (var legacy in existing.Where(e => e.SlotKey == Guid.Empty)) legacy.SlotKey = Guid.NewGuid();
        var bySlot = existing.GroupBy(e => e.SlotKey).ToDictionary(g => g.Key, g => g.First());
        var used = new HashSet<Guid>();
        var position = 0;
        foreach (var inputExercise in exercises)
        {
            var row = inputExercise.SlotKey is { } slot && bySlot.TryGetValue(slot, out var stable)
                ? stable
                : null;
            row ??= new TemplateExercise { UserId = db.CurrentUser!.Value, TemplateId = id };
            if (inputExercise.SlotKey is { } supplied) row.SlotKey = supplied;
            var previousName = row.SourceName;
            row.ExerciseId = inputExercise.ExerciseId; row.SourceName = inputExercise.SourceName.Trim();
            row.Note = inputExercise.Note?.Trim() ?? ""; row.Position = position++;
            row.SetsJson = Json.Write(inputExercise.Sets); row.SequenceGroup = inputExercise.SequenceGroup?.Trim() ?? "";
            row.RestSeconds = inputExercise.RestSeconds;
            row.SubstitutionsJson = Json.Write((inputExercise.Substitutions ?? []).Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()).Take(Validation.MaxSubstitutions).ToList());
            row.SourcePage = inputExercise.SourcePage;
            var demoLinks = inputExercise.DemoLinks is null
                ? Json.Read<Dictionary<string, string>>(row.DemoLinksJson)
                : ImportDemoLinks.NormalizeMap(inputExercise.DemoLinks);
            row.RepeatRole = inputExercise.RepeatRole;
            row.DemoLinksJson = Json.Write(demoLinks);
            row.DemoUrl = ImportDemoLinks.ForName(demoLinks, row.SourceName)
                ?? (string.Equals(previousName, row.SourceName, StringComparison.OrdinalIgnoreCase)
                    ? ImportDemoLinks.Video(inputExercise.DemoUrl) ?? row.DemoUrl
                    : "");
            used.Add(row.Id);
            if (!existing.Contains(row)) db.TemplateExercises.Add(row);
        }
        db.TemplateExercises.RemoveRange(existing.Where(e => !used.Contains(e.Id)));
    }

    public async Task<TemplateSubstitutionResult> Swap(Guid templateId, TemplateSubstitutionInput input, CancellationToken ct)
    {
        Validation.Name(input.ReplacementName, "Replacement exercise", 160);
        Validation.Require(input.Scope is "slot" or "phase", "Substitution scope must be slot or phase.");
        Validation.Require(input.TemplateExerciseId is not null || input.SlotKey is not null, "Choose an exercise slot before swapping.");
        await catalog.RequireActive(input.ReplacementExerciseId, ct);
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var template = await db.Templates.SingleOrDefaultAsync(t => t.Id == templateId, ct);
        Validation.Require(template != null, "That workout no longer exists.", 404);
        var templateRow = template!;
        RequireFresh(input.Revision, templateRow.Revision);
        var locks = await ProgramLockState.ForTemplate(db, templateRow, ct);
        RequireEditable(locks, templateRow);
        var existingExercises = await db.TemplateExercises.Where(e => e.TemplateId == templateId).OrderBy(e => e.Position).ToListAsync(ct);
        EnsureBaseline(templateRow, existingExercises);
        var target = existingExercises.SingleOrDefault(e =>
            (input.TemplateExerciseId == null || e.Id == input.TemplateExerciseId) &&
            (input.SlotKey == null || e.SlotKey == input.SlotKey));
        Validation.Require(target != null, "That exercise slot no longer exists.", 404);
        var targetRow = target!;
        var replacement = input.ReplacementName.Trim();
        if (input.ReplacementExerciseId is { } replacementId)
            replacement = await catalog.NameFor(replacementId, ct);

        var templatesToChange = new List<WorkoutTemplate> { templateRow };
        if (input.Scope == "phase")
        {
            Validation.Require(templateRow.ProgramId is not null, "Phase substitutions are available for saved programs only.", 409);
            var phaseId = templateRow.ProgramPhaseId;
            ProgramPhase? phaseRow = null;
            if (phaseId is null)
            {
                var phases = await db.ProgramPhases.Where(p => p.ProgramId == templateRow.ProgramId).OrderBy(p => p.Position).ToListAsync(ct);
                var matches = phases.Where(p => templateRow.Week >= p.WeekFrom && templateRow.Week <= p.WeekTo &&
                    string.Equals(p.Block, templateRow.Block, StringComparison.OrdinalIgnoreCase) &&
                    (string.IsNullOrWhiteSpace(templateRow.Phase) || string.Equals(p.Name, templateRow.Phase, StringComparison.OrdinalIgnoreCase))).ToList();
                Validation.Require(matches.Count == 1, "This phase target is ambiguous. Refresh the program before swapping exercises.", 409);
                phaseRow = matches[0]; phaseId = phaseRow.Id; templateRow.ProgramPhaseId = phaseId;
            }
            phaseRow ??= await db.ProgramPhases.SingleOrDefaultAsync(p => p.Id == phaseId, ct);
            Validation.Require(phaseRow is not null, "That phase no longer exists. Refresh the program before swapping exercises.", 409);
            templatesToChange = await db.Templates.Where(t => t.ProgramId == templateRow.ProgramId && !t.IsRestDay &&
                t.Week >= phaseRow!.WeekFrom && t.Week <= phaseRow.WeekTo &&
                (t.ProgramPhaseId == phaseId || (t.ProgramPhaseId == null && t.Block == phaseRow.Block && t.Phase == templateRow.Phase)))
                .OrderBy(t => t.Week).ThenBy(t => t.Position).ToListAsync(ct);
            var active = await db.Workouts.Where(w => w.ProgramId == templateRow.ProgramId && w.Active && w.TemplateId != null)
                .Select(w => w.TemplateId!.Value).ToHashSetAsync(ct);
            templatesToChange = templatesToChange.Where(t => !active.Contains(t.Id) && !locks.IsLocked(t)).ToList();
            Validation.Require(templatesToChange.Count > 0, "There are no remaining workouts in this phase.", 409);
        }
        var affected = new List<SubstitutionAffectedSlot>();
        var slotRows = await SlotRows(templatesToChange, targetRow, input.Scope == "phase", tracked: true, ct);
        foreach (var rowTemplate in templatesToChange)
        {
            if (rowTemplate.ProgramPhaseId is null && input.Scope == "phase") rowTemplate.ProgramPhaseId = templateRow.ProgramPhaseId;
            var row = slotRows[rowTemplate.Id].SingleOrDefault();
            if (row is null) continue;
            row.ExerciseId = input.ReplacementExerciseId; row.SourceName = replacement;
            row.DemoUrl = ImportDemoLinks.ForName(Json.Read<Dictionary<string, string>>(row.DemoLinksJson), replacement) ?? "";
            rowTemplate.Revision++;
            affected.Add(new SubstitutionAffectedSlot(rowTemplate.Id, row.Id, row.SlotKey, rowTemplate.Week, rowTemplate.Name));
        }
        Validation.Require(affected.Count > 0, "No matching exercise slots remain in this scope.", 409);
        await AdvanceProgramRevision(templateRow.ProgramId, ct);
        await Receipt(input.IdempotencyId, ct);
        await db.SaveChangesAsync(ct); await gate.Commit(ct);
        return new TemplateSubstitutionResult(await Get(templateId, ct), input.Scope, affected, input.ReplacementExerciseId, replacement);
    }

    /// Read-only phase preview used before a phase-wide edit is confirmed in the UI.
    public async Task<TemplateSubstitutionResult> Preview(Guid templateId, TemplateSubstitutionInput input, CancellationToken ct)
    {
        Validation.Require(input.Scope is "slot" or "phase", "Substitution scope must be slot or phase.");
        Validation.Require(input.TemplateExerciseId is not null || input.SlotKey is not null, "Choose an exercise slot before swapping.");
        var template = await db.Templates.AsNoTracking().SingleOrDefaultAsync(t => t.Id == templateId, ct);
        Validation.Require(template != null, "That workout no longer exists.", 404);
        var target = await db.TemplateExercises.AsNoTracking().SingleOrDefaultAsync(e => e.TemplateId == templateId &&
            (input.TemplateExerciseId == null || e.Id == input.TemplateExerciseId) && (input.SlotKey == null || e.SlotKey == input.SlotKey), ct);
        Validation.Require(target != null, "That exercise slot no longer exists.", 404);
        var templateRow = template!; var targetRow = target!;
        var locks = await ProgramLockState.ForTemplate(db, templateRow, ct);
        var candidates = new List<WorkoutTemplate> { templateRow };
        if (input.Scope == "phase")
        {
            Validation.Require(templateRow.ProgramId is not null, "Phase substitutions are available for saved programs only.", 409);
            var phase = templateRow.ProgramPhaseId is { } phaseId
                ? await db.ProgramPhases.AsNoTracking().SingleOrDefaultAsync(p => p.Id == phaseId, ct)
                : (await db.ProgramPhases.AsNoTracking().Where(p => p.ProgramId == templateRow.ProgramId).ToListAsync(ct)).Where(p =>
                    templateRow.Week >= p.WeekFrom && templateRow.Week <= p.WeekTo && p.Block == templateRow.Block &&
                    (string.IsNullOrWhiteSpace(templateRow.Phase) || p.Name == templateRow.Phase)).SingleOrDefault();
            Validation.Require(phase is not null, "This phase target is ambiguous. Refresh the program before swapping exercises.", 409);
            candidates = await db.Templates.AsNoTracking().Where(t => t.ProgramId == templateRow.ProgramId && !t.IsRestDay &&
                t.Week >= phase!.WeekFrom && t.Week <= phase.WeekTo &&
                (t.ProgramPhaseId == phase.Id || (t.ProgramPhaseId == null && t.Block == phase.Block && t.Phase == templateRow.Phase)))
                .OrderBy(t => t.Week).ThenBy(t => t.Position).ToListAsync(ct);
            var active = await db.Workouts.AsNoTracking().Where(w => w.ProgramId == templateRow.ProgramId && w.Active && w.TemplateId != null)
                .Select(w => w.TemplateId!.Value).ToHashSetAsync(ct);
            candidates = candidates.Where(t => !active.Contains(t.Id) && !locks.IsLocked(t)).ToList();
        }
        var affected = new List<SubstitutionAffectedSlot>();
        var slotRows = await SlotRows(candidates, targetRow, input.Scope == "phase", tracked: false, ct);
        foreach (var candidate in candidates)
        {
            var row = slotRows[candidate.Id].SingleOrDefault();
            if (row is not null) affected.Add(new SubstitutionAffectedSlot(candidate.Id, row.Id, row.SlotKey, candidate.Week, candidate.Name));
        }
        return new TemplateSubstitutionResult(await Get(templateId, ct), input.Scope, affected, input.ReplacementExerciseId, input.ReplacementName.Trim());
    }

    public async Task Delete(Guid id, CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var template = await db.Templates.SingleOrDefaultAsync(t => t.Id == id, ct);
        Validation.Require(template != null, "That workout no longer exists.", 404);
        Validation.Require(template!.ProgramId is null, "Use the program editor to remove a program day.", 409);
        Validation.Require(!await db.Workouts.AnyAsync(w => w.TemplateId == id && w.Active, ct), "Finish or discard the active workout before deleting its plan.", 409);
        db.TemplateExercises.RemoveRange(await db.TemplateExercises.Where(e => e.TemplateId == id).ToListAsync(ct));
        db.Templates.Remove(template);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
    }

    public void AddExercises(Guid templateId, List<TemplateExerciseInput> exercises)
    {
        var position = 0;
        foreach (var exercise in exercises)
            db.TemplateExercises.Add(new TemplateExercise
            {
                UserId = db.CurrentUser!.Value, TemplateId = templateId, ExerciseId = exercise.ExerciseId,
                SourceName = exercise.SourceName.Trim(), Note = exercise.Note?.Trim() ?? "", Position = position++,
                SetsJson = Json.Write(exercise.Sets), SequenceGroup = exercise.SequenceGroup?.Trim() ?? "",
                RestSeconds = exercise.RestSeconds,
                SubstitutionsJson = Json.Write((exercise.Substitutions ?? []).Where(s => !string.IsNullOrWhiteSpace(s)).Select(s => s.Trim()).Take(Validation.MaxSubstitutions).ToList()),
                RepeatRole = exercise.RepeatRole, SourcePage = exercise.SourcePage, SlotKey = exercise.SlotKey ?? Guid.NewGuid(),
                DemoLinksJson = Json.Write(ImportDemoLinks.NormalizeMap(exercise.DemoLinks)),
                DemoUrl = ImportDemoLinks.ForName(exercise.DemoLinks, exercise.SourceName)
                    ?? ImportDemoLinks.Video(exercise.DemoUrl) ?? ""
            });
    }

    public async Task ValidateInput(TemplateInput input, CancellationToken ct, bool requireWorkingRpe = true,
        IEnumerable<TemplateExercise>? existing = null)
    {
        Validation.Name(input.Name, "Workout name");
        Validation.Text(input.Focus, 120, "Focus"); Validation.Text(input.Note, 2000, "Workout notes");
        Validation.Text(input.Block, 80, "Block"); Validation.Text(input.Phase, 120, "Phase");
        Validation.Require(input.PhaseWeek is > 0 and <= 104, "Phase week must be between 1 and 104.");
        Validation.Require(input.IsRestDay ? input.Exercises is { Count: 0 } : input.Exercises is { Count: > 0 },
            input.IsRestDay ? "A rest day cannot contain exercises." : "Add at least one exercise to this workout.");
        Validation.Require(input.Exercises.Count <= 40, "A workout can have at most 40 exercises.");
        var suppliedSlots = input.Exercises.Where(exercise => exercise.SlotKey is not null).Select(exercise => exercise.SlotKey!.Value).ToList();
        Validation.Require(suppliedSlots.Count == suppliedSlots.Distinct().Count(), "A workout cannot reuse an exercise slot key.");
        var trackingModes = await CatalogService.TrackingModesFor(db, input.Exercises.Select(exercise => exercise.ExerciseId), ct);
        foreach (var exercise in input.Exercises)
        {
            Validation.Name(exercise.SourceName, "Exercise name", 160);
            Validation.Text(exercise.Note, 1000, "Exercise notes");
            Validation.Require(exercise.SourcePage is null || exercise.SourcePage.Value is > 0 and <= ProgramLimits.MaxSourcePage, "Exercise source page is invalid.");
            Validation.Text(exercise.SequenceGroup, 8, "Sequence group");
            Validation.Substitutions(exercise.Substitutions);
            Validation.ExerciseRestSeconds(exercise.RestSeconds);
            Validation.Prescriptions(exercise.Sets, requireWorkingRpe,
                timed: exercise.ExerciseId is { } id && trackingModes.ContainsKey(id));
            if (requireWorkingRpe)
            {
                foreach (var set in exercise.Sets)
                    Validation.Require(string.IsNullOrWhiteSpace(set.Rir) || ProgressionEvidence.PrescribedReserve(set.Rir.Trim()) is not null,
                        "RIR must be a target from 0 to 10, a range such as 1-2, or a minimum such as 5+.");
            }
        }
        // A saved slot can keep its archived movement. New links must still be active.
        var retained = existing?.Select(exercise => ((Guid?)exercise.SlotKey, exercise.ExerciseId)).ToHashSet() ?? [];
        await catalog.RequireAllActive(input.Exercises
            .Where(exercise => !retained.Contains((exercise.SlotKey, exercise.ExerciseId)))
            .Select(exercise => exercise.ExerciseId), ct);
    }

    /// The slot a swap or restore touches in each template, read for every template at once. A
    /// phase-scope change also matches a row at the target slot's position.
    private async Task<ILookup<Guid, TemplateExercise>> SlotRows(IEnumerable<WorkoutTemplate> templates, TemplateExercise target,
        bool matchPosition, bool tracked, CancellationToken ct)
    {
        var ids = templates.Select(t => t.Id).ToList();
        var slotKey = target.SlotKey;
        var position = target.Position;
        var source = tracked ? db.TemplateExercises : db.TemplateExercises.AsNoTracking();
        var rows = await source.Where(e => ids.Contains(e.TemplateId) &&
            (e.SlotKey == slotKey || (matchPosition && e.Position == position))).ToListAsync(ct);
        return rows.ToLookup(e => e.TemplateId);
    }

    /// A day the active run has already passed is history; its plan is no longer edited.
    public static void RequireEditable(ProgramLockState locks, WorkoutTemplate day)
        => Validation.Require(!locks.IsLocked(day),
            "This day is already past in the active program, so it can no longer be edited.", 409);

    public static void RequireFresh(int? supplied, int actual)
        => Validation.Require(supplied == null || supplied == actual, "This changed on another device. Refresh to see the newer version before saving.", 409);

    /// A replayed request carrying a spent idempotency id fails the primary key, which the
    /// pipeline reports as a conflict rather than writing the same change twice.
    public async Task Receipt(Guid? id, CancellationToken ct)
    {
        if (id == null) return;
        Validation.Require(!await db.Receipts.AnyAsync(r => r.Id == id, ct), "This change was already saved.", 409);
        db.Receipts.Add(new MutationReceipt { UserId = db.CurrentUser!.Value, Id = id.Value });
    }
}
