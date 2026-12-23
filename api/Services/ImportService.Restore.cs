using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed partial class ImportService
{
    public async Task<ImportView> RestoreDraft(Guid id, int? revision, CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var import = await db.Imports.SingleOrDefaultAsync(i => i.Id == id, ct);
        Validation.Require(import != null, "That import no longer exists.", 404);
        Validation.Require(import!.Status == ImportStatus.Ready, "This import is no longer editable.", 409);
        TemplateService.RequireFresh(revision, import.Revision);
        if (string.IsNullOrEmpty(import.DraftBaselineJson)) import.DraftBaselineJson = import.DraftJson;
        Validation.Require(!string.IsNullOrEmpty(import.DraftBaselineJson), "No default baseline exists for this draft.", 409);

        var baselineDraft = ImportBaselineCache.Read(id, import.DraftBaselineJson)
            ?? ImportValidation.NormalizeDraft(Json.Read<ImportDraft>(import.DraftBaselineJson));
        await ValidateDraft(baselineDraft, ct);
        import.DraftJson = Json.Write(baselineDraft);
        import.Revision++;
        UpdateCounters(import, baselineDraft);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return await Saved(import, baselineDraft, ct);
    }

    public async Task<ImportView> RestoreExercise(Guid id, Guid exerciseLineId, int? revision, CancellationToken ct)
    {
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var import = await db.Imports.SingleOrDefaultAsync(i => i.Id == id, ct);
        Validation.Require(import != null, "That import no longer exists.", 404);
        Validation.Require(import!.Status == ImportStatus.Ready, "This import is no longer editable.", 409);
        TemplateService.RequireFresh(revision, import.Revision);
        if (string.IsNullOrEmpty(import.DraftBaselineJson)) import.DraftBaselineJson = import.DraftJson;
        Validation.Require(!string.IsNullOrEmpty(import.DraftBaselineJson), "No default baseline exists for this draft.", 409);

        var baselineDraft = ImportBaselineCache.Read(id, import.DraftBaselineJson)
            ?? ImportValidation.NormalizeDraft(Json.Read<ImportDraft>(import.DraftBaselineJson));
        var baselineExercise = baselineDraft.Workouts.SelectMany(w => w.Exercises).FirstOrDefault(e => e.LineId == exerciseLineId);
        Validation.Require(baselineExercise != null, "That exercise cannot be restored to its default.", 404);

        var draft = ImportValidation.NormalizeDraft(Json.Read<ImportDraft>(import.DraftJson));
        var targetWorkout = draft.Workouts.FirstOrDefault(w => w.Exercises.Any(e => e.LineId == exerciseLineId));
        Validation.Require(targetWorkout != null, "That exercise is no longer in this draft.", 404);

        var nextExercises = targetWorkout!.Exercises.Select(e => e.LineId == exerciseLineId ? baselineExercise! : e).ToList();
        var nextWorkout = targetWorkout with { Exercises = nextExercises };
        var nextDraft = ImportValidation.NormalizeDraft(draft with { Workouts = draft.Workouts.Select(w => w.LineId == nextWorkout.LineId ? nextWorkout : w).ToList() });

        await ValidateWorkout(nextWorkout, ct);
        import.DraftJson = Json.Write(nextDraft);
        import.Revision++;
        UpdateCounters(import, nextDraft);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return await Saved(import, nextDraft, ct);
    }

    public static (bool CanRestoreDraft, List<Guid> RestorableExerciseLineIds) AnalyzeRestorability(AiImport import, ImportDraft? draft)
        => AnalyzeRestorability(import, draft is null ? null : ImportValidation.NormalizeDraft(draft), null);

    /// A view already holds the parsed baseline, so it hands it over instead of having it parsed again.
    private static (bool CanRestoreDraft, List<Guid> RestorableExerciseLineIds) AnalyzeRestorability(
        AiImport import, ImportDraft? draft, ImportDraft? parsedBaseline)
    {
        if (import.Status != ImportStatus.Ready)
            return (false, []);

        var baselineJson = string.IsNullOrEmpty(import.DraftBaselineJson) ? import.DraftJson : import.DraftBaselineJson;
        if (string.IsNullOrEmpty(baselineJson))
            return (false, []);

        var baselineDraft = parsedBaseline ?? ImportBaselineCache.Read(import.Id, baselineJson)
            ?? ImportValidation.NormalizeDraft(Json.Read<ImportDraft>(baselineJson));
        var currentDraft = draft is not null
            ? draft
            : (string.IsNullOrEmpty(import.DraftJson) ? null : ImportValidation.NormalizeDraft(Json.Read<ImportDraft>(import.DraftJson)));
        if (currentDraft is null)
            return (false, []);

        var canRestoreDraft = DraftDiffers(currentDraft, baselineDraft);
        var restorableIds = new List<Guid>();

        var baselineExercises = baselineDraft.Workouts.SelectMany(w => w.Exercises).ToDictionary(e => e.LineId);
        foreach (var exercise in currentDraft.Workouts.SelectMany(w => w.Exercises))
        {
            if (baselineExercises.TryGetValue(exercise.LineId, out var baseline)
                && (ExerciseDiffers(exercise, baseline) || TextDiffers(exercise.RepeatRole, baseline.RepeatRole)))
            {
                restorableIds.Add(exercise.LineId);
            }
        }

        return (canRestoreDraft, restorableIds);
    }

    public static bool DraftDiffers(ImportDraft current, ImportDraft baseline)
    {
        if ((current.ProgramName?.Trim() ?? "") != (baseline.ProgramName?.Trim() ?? "")) return true;
        if (current.KeptIssues is { Count: > 0 } || current.SourceWeekDays != baseline.SourceWeekDays) return true;
        if (current.Workouts.Count != baseline.Workouts.Count) return true;
        for (var i = 0; i < current.Workouts.Count; i++)
        {
            if (WorkoutDiffers(current.Workouts[i], baseline.Workouts[i]) || LinksDiffer(current.Workouts[i], baseline.Workouts[i])) return true;
        }
        return false;
    }

    /// Repeat links can be restored like any other edit, but changing one says nothing about the
    /// values a review item asks about, so `WorkoutDiffers` and `ExerciseDiffers` leave them out.
    private static bool LinksDiffer(DraftWorkout current, DraftWorkout baseline)
        => TextDiffers(current.RepeatGroup, baseline.RepeatGroup)
            || current.Exercises.Zip(baseline.Exercises).Any(pair => TextDiffers(pair.First.RepeatRole, pair.Second.RepeatRole));

    private static bool TextDiffers(string? current, string? baseline) => (current?.Trim() ?? "") != (baseline?.Trim() ?? "");

    public static bool WorkoutDiffers(DraftWorkout current, DraftWorkout baseline)
    {
        if (current.LineId != baseline.LineId) return true;
        if (current.Week != baseline.Week) return true;
        if ((current.Name?.Trim() ?? "") != (baseline.Name?.Trim() ?? "")) return true;
        if ((current.Focus?.Trim() ?? "") != (baseline.Focus?.Trim() ?? "")) return true;
        if ((current.Notes?.Trim() ?? "") != (baseline.Notes?.Trim() ?? "")) return true;
        if ((current.Block?.Trim() ?? "") != (baseline.Block?.Trim() ?? "")) return true;
        if ((current.Phase?.Trim() ?? "") != (baseline.Phase?.Trim() ?? "")) return true;
        if (current.PhaseWeek != baseline.PhaseWeek) return true;
        if (current.IsRestDay != baseline.IsRestDay) return true;
        if (current.SourcePage != baseline.SourcePage) return true;
        if (current.Exercises.Count != baseline.Exercises.Count) return true;
        for (var i = 0; i < current.Exercises.Count; i++)
        {
            if (ExerciseDiffers(current.Exercises[i], baseline.Exercises[i])) return true;
        }
        return false;
    }

    internal static bool ExerciseDiffers(DraftExercise current, DraftExercise baseline)
    {
        if (current.ExerciseId != baseline.ExerciseId) return true;
        if (!string.Equals(current.SourceName?.Trim(), baseline.SourceName?.Trim(), StringComparison.OrdinalIgnoreCase)) return true;
        if ((current.Notes?.Trim() ?? "") != (baseline.Notes?.Trim() ?? "")) return true;
        if ((current.SequenceGroup?.Trim() ?? "") != (baseline.SequenceGroup?.Trim() ?? "")) return true;
        if (current.RestSeconds != baseline.RestSeconds) return true;
        if (current.SourcePage != baseline.SourcePage) return true;
        var curSubs = current.Substitutions ?? [];
        var baseSubs = baseline.Substitutions ?? [];
        if (curSubs.Count != baseSubs.Count || !curSubs.SequenceEqual(baseSubs, StringComparer.OrdinalIgnoreCase)) return true;
        if (current.Sets.Count != baseline.Sets.Count) return true;
        for (var i = 0; i < current.Sets.Count; i++)
        {
            var cs = current.Sets[i]; var bs = baseline.Sets[i];
            if (cs.RepMin != bs.RepMin || cs.RepMax != bs.RepMax || cs.TargetRpe != bs.TargetRpe ||
                cs.RestSeconds != bs.RestSeconds || (cs.Tempo ?? "") != (bs.Tempo ?? "") ||
                (cs.LoadText ?? "") != (bs.LoadText ?? "") || (cs.Notes ?? "") != (bs.Notes ?? "") ||
                cs.Warmup != bs.Warmup || cs.SourcePage != bs.SourcePage ||
                cs.RepsSource != bs.RepsSource || cs.RpeSource != bs.RpeSource || cs.RestSource != bs.RestSource ||
                (cs.RepsText ?? "") != (bs.RepsText ?? "") || (cs.RestText ?? "") != (bs.RestText ?? "") ||
                (cs.Rir ?? "") != (bs.Rir ?? ""))
                return true;
        }
        return false;
    }
}
