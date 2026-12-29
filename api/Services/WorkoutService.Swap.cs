using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// RemoveLoggedSets lists the logged sets the lifter was shown and agreed to lose with the swap. Without it, as from an
/// older app, an exercise with logged sets is not swapped.
public record SessionSubstitutionInput(Guid SessionExerciseId, Guid? ReplacementExerciseId, string ReplacementName,
    int? Revision, Guid? IdempotencyId, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<Guid>? RemoveLoggedSets = null);

public sealed partial class WorkoutService
{
    /// Swaps an exercise in the running session in place: its slot, sets and targets stay, with loads for the replacement.
    /// Logged sets belong to the movement actually lifted, so they go with it, once the lifter was shown each of them.
    public async Task<SessionView> Swap(Guid id, SessionSubstitutionInput input, CancellationToken ct)
    {
        var requestHash = Fingerprint(input);
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var session = await db.Workouts.SingleOrDefaultAsync(w => w.Id == id, ct);
        Validation.Require(session != null, "That workout no longer exists.", 404);
        var swapSession = session!;
        var replay = await ReplayWorkoutMutation(id, input.IdempotencyId, "workout.exercise.substitute", requestHash, ct);
        if (replay is not null)
        {
            await gate.Commit(ct);
            return replay;
        }
        Validation.Require(swapSession.Active, "This workout is already saved to your history.", 409);
        TemplateService.RequireFresh(input.Revision, swapSession.Revision);
        Validation.Name(input.ReplacementName, "Replacement exercise", 160);
        await catalog.RequireActive(input.ReplacementExerciseId, ct);
        var source = await db.SessionExercises.SingleOrDefaultAsync(e => e.Id == input.SessionExerciseId && e.SessionId == id, ct);
        Validation.Require(source != null, "That exercise is no longer in this workout.", 404);
        var sourceRow = source!;
        var replacementName = input.ReplacementName.Trim();
        if (input.ReplacementExerciseId is { } replacementId)
            replacementName = await catalog.NameFor(replacementId, ct);
        var replacementModel = input.ReplacementExerciseId is { } modelId
            ? (await catalog.LoadModelsFor([modelId], ct)).GetValueOrDefault(modelId, LoadModels.External)
            : LoadModels.External;
        var sets = await db.Sets.Where(s => s.SessionExerciseId == sourceRow.Id).OrderBy(s => s.Position).ToListAsync(ct);
        var logged = sets.Where(s => s.Done).ToList();
        RequireShown(logged.Select(s => s.Id), input.RemoveLoggedSets, "Cannot swap an exercise after completing sets.",
            "Another set of this exercise was logged. Check it before swapping.");
        var groupKey = sourceRow.SwapGroupKey ?? Guid.NewGuid();
        sourceRow.SwapGroupKey = groupKey;
        sourceRow.OriginalExerciseId ??= sourceRow.ExerciseId;
        if (string.IsNullOrWhiteSpace(sourceRow.OriginalNameSnapshot)) sourceRow.OriginalNameSnapshot = sourceRow.NameSnapshot;
        sourceRow.ExerciseId = input.ReplacementExerciseId;
        sourceRow.NameSnapshot = replacementName;
        sourceRow.DemoUrl = DemoLinks.ForName(
            Json.Read<Dictionary<string, string>>(sourceRow.DemoLinksJson), replacementName) ?? "";
        sourceRow.LoadModel = replacementModel;
        sourceRow.ProgressionJson = "";
        sourceRow.IsReplacement = true;
        var repFill = SetsHoldingRepFill(sourceRow, sets);
        foreach (var set in logged)
        {
            set.Done = false;
            set.DurationSeconds = null;
            if (set.Warmup) continue;
            set.Reps = null;
            repFill.Add(set.Id);
        }
        foreach (var set in sets) ClearUnfinishedSet(set, replacementModel, replacementName);
        await RefreshReplacementSuggestions(swapSession, sourceRow, sets, replacementModel, repFill, ct);
        db.ExerciseSubstitutions.Add(new ExerciseSubstitution
        {
            UserId = swapSession.UserId, SessionId = swapSession.Id, SourceTemplateExerciseId = sourceRow.SourceTemplateExerciseId,
            SourceSlotKey = sourceRow.SourceSlotKey, SourcePhaseId = sourceRow.SourcePhaseId, OriginalExerciseId = sourceRow.OriginalExerciseId,
            OriginalName = sourceRow.OriginalNameSnapshot, ReplacementExerciseId = input.ReplacementExerciseId, ReplacementName = replacementName,
            Scope = sourceRow.SourcePhaseId is null ? "slot" : "phase", PendingRetention = sourceRow.SourcePhaseId is not null
        });
        swapSession.Revision++;
        await RecordWorkoutMutation(input.IdempotencyId, id, "workout.exercise.substitute", requestHash, ct, receiptChecked: true);
        await db.SaveChangesAsync(ct); await gate.Commit(ct);
        return await Get(id, ct);
    }

    private static void ClearUnfinishedSet(CompletedSet set, string replacementModel, string replacementName)
    {
        set.WeightKg = null; set.SystemLoadKg = null; set.SuggestionJson = "";
        set.Rpe = null; set.Rir = null;
        set.ResistanceMode = set.Warmup ? WarmupResistanceMode(replacementModel, replacementName) : ResolveResistanceMode(replacementModel, replacementName);
    }

    /// Logged sets are only ever dropped by name: one logged on another device since the question was asked is in nobody's
    /// list, so it stops the request. `unasked` answers a device that never asked.
    private static void RequireShown(IEnumerable<Guid> logged, List<Guid>? shown, string unasked, string unseen)
        => Validation.Require(logged.All(id => shown?.Contains(id) == true), shown is null ? unasked : unseen, 409);
}
