using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// A workout started from a copy the device saved before its plan was edited somewhere else.
public sealed partial class WorkoutService
{
    /// Names the exercises whose plan is no longer what this workout started with, or null when it is the same plan.
    /// An empty list is a plan whose exercises only changed places.
    private async Task<List<string>?> PlanChangesSince(WorkoutSession session, CancellationToken ct)
    {
        if (session.TemplateId is not { } templateId) return null;
        var rows = await db.TemplateExercises.AsNoTracking().Where(row => row.TemplateId == templateId).OrderBy(row => row.Position).ToListAsync(ct);
        var started = SessionStartPlan.Read(session, []).OrderBy(row => row.Position).ToList();
        if (started.Select(row => row.SourceTemplateExerciseId).SequenceEqual(rows.Select(row => (Guid?)row.Id))
            && started.Zip(rows).All(pair => IsStillPlanned(pair.First, pair.Second))) return null;

        var names = await templates.CatalogNames(rows.Select(row => row.ExerciseId), ct);
        var before = started.Where(row => row.SourceTemplateExerciseId is not null).ToDictionary(row => row.SourceTemplateExerciseId!.Value);
        var changed = rows.Where(row => !before.TryGetValue(row.Id, out var old) || !IsStillPlanned(old, row))
            .Select(row => row.ExerciseId is { } id && names.TryGetValue(id, out var name) ? name : row.SourceName);
        var kept = rows.Select(row => (Guid?)row.Id).ToHashSet();
        var removed = started.Where(row => !kept.Contains(row.SourceTemplateExerciseId))
            .Select(row => Json.Read<SessionExerciseBaseline>(row.BaselineJson).NameSnapshot);
        return changed.Concat(removed).Distinct().ToList();
    }

    /// Finishing never offers later workouts a change to one of these exercises: it was made to targets the plan has left behind.
    private async Task MarkEditedPlan(WorkoutSession session, CancellationToken ct)
    {
        var rows = await db.TemplateExercises.AsNoTracking().Where(row => row.TemplateId == session.TemplateId).ToDictionaryAsync(row => row.Id, ct);
        session.StartPlanJson = Json.Write(SessionStartPlan.Read(session, []).Select(started => started with
        {
            PlanEdited = started.SourceTemplateExerciseId is not { } id || !rows.TryGetValue(id, out var row) || !IsStillPlanned(started, row)
        }).ToList());
    }

    private static bool IsStillPlanned(SessionStartExercise started, TemplateExercise row)
    {
        var baseline = Json.Read<SessionExerciseBaseline>(started.BaselineJson);
        return baseline.ExerciseId == row.ExerciseId && (row.ExerciseId is not null || baseline.NameSnapshot == row.SourceName)
            && baseline.Note == row.Note && baseline.RestSeconds == row.RestSeconds && baseline.SequenceGroup == row.SequenceGroup
            && Json.Read<List<SetPrescription>>(baseline.PrescriptionJson)
                .SequenceEqual(LoadBasis.ApplyPrescriptions(Json.Read<List<SetPrescription>>(row.SetsJson), row.Note));
    }

    /// Lets a start of the current plan take the place of the older copy a device opened, dropping only logged sets the lifter
    /// agreed to lose. The caller's transaction brings the older one back when the new start is refused.
    private async Task RemoveReplacedWorkout(Guid? replaces, List<Guid>? removeLoggedSets, CancellationToken ct)
    {
        if (replaces is null || await db.Workouts.SingleOrDefaultAsync(row => row.Id == replaces && row.Active, ct) is not { } older) return;
        var logged = await (from exercise in db.SessionExercises
            join set in db.Sets on exercise.Id equals set.SessionExerciseId
            where exercise.SessionId == older.Id && set.Done
            select set.Id).ToListAsync(ct);
        RequireShown(logged, removeLoggedSets, "A set is already logged, so this workout was kept.",
            "Another set was logged, so this workout was kept. Check it before switching.");
        await Remove(older, ct);
        await db.SaveChangesAsync(ct);
    }
}
