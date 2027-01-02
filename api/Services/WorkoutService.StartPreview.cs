using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// One planned set's load as Start would pre-fill it. `Position` is the set's index in the plan.
public sealed record StartPreviewSet(int Position, bool Warmup, double? WeightKg, string ResistanceMode);

public sealed record StartPreviewExercise(Guid TemplateExerciseId, List<StartPreviewSet> Sets);

/// Everything Start would write for one planned exercise, before it is thrown away. The app's
/// preview reads only the loads; the personal API also reads names, reps, effort and reasons.
internal sealed record PlannedPreviewExercise(SessionExercise Exercise, List<CompletedSet> Sets, LoadOptions? ExternalLoadOptions);

public sealed partial class WorkoutService
{
    /// The loads Start would pre-fill for a workout plan, so the preview can show them before anything
    /// exists. It runs the same planning as Start and then discards it: nothing is saved, no lock is
    /// taken, and a later Start recomputes from whatever history exists by then. `glance` is the app's first
    /// page, which shows the loads beside everything else and must not wait for Nutrition to wake.
    public async Task<List<StartPreviewExercise>> StartPreview(Guid templateId, CancellationToken ct, bool glance = false)
        => (await PlannedPreview(templateId, ct, glance))
            .Select(row => new StartPreviewExercise(row.Exercise.SourceTemplateExerciseId!.Value, row.Sets
                .Select(set => new StartPreviewSet(set.Position, set.Warmup, set.WeightKg, set.ResistanceMode)).ToList()))
            .ToList();

    /// The one start-preview planning pass, shared by the app preview and the personal API.
    internal async Task<List<PlannedPreviewExercise>> PlannedPreview(Guid templateId, CancellationToken ct, bool glance = false)
    {
        var contextResult = await nutrition.Get(ct, savedOnly: glance);
        var template = await db.Templates.AsNoTracking().SingleOrDefaultAsync(t => t.Id == templateId, ct);
        Validation.Require(template != null, "That workout plan no longer exists.", 404);
        if (template!.IsRestDay) return [];
        var session = new WorkoutSession
        {
            UserId = db.CurrentUser!.Value, TemplateId = template.Id, Name = template.Name, GymProfileId = await GymProfiles.ActiveId(db, ct)
        };
        try
        {
            var previewLoads = new Dictionary<Guid, LoadOptions>();
            await PlanSessionSets(session, template, contextResult, ChooseBodyWeight(contextResult.Context), ct, previewLoads);
            var sets = db.Sets.Local.ToLookup(set => set.SessionExerciseId);
            return db.SessionExercises.Local.Where(row => row.SessionId == session.Id && row.SourceTemplateExerciseId is not null)
                .OrderBy(row => row.Position)
                .Select(row => new PlannedPreviewExercise(row, sets[row.Id].OrderBy(set => set.Position).ToList(), previewLoads.GetValueOrDefault(row.Id)))
                .ToList();
        }
        finally { db.ChangeTracker.Clear(); }
    }
}
