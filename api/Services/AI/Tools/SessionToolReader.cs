using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services.AI.Tools;

/// Reads the exercises and sets of workouts for every tool that shows them, so a workout in progress, a finished one and
/// the history list agree on what a set is. Which records the model may act on stays with each tool.
internal sealed class SessionToolReader(AppDb db, AiToolContext context)
{
    public const int NoteLength = 600;

    /// SetNumber counts every set in order; WorkingSet leaves warm-ups out, as the app does.
    public sealed record SetRow(int SetNumber, int? WorkingSet, bool Warmup, bool Done, double? Weight, int? Reps, string? Rir, double? Rpe,
        int? DurationSeconds, string? Technique, string? Target, double? SuggestedWeight, int? SuggestedReps, string? SuggestionReason);

    public sealed record ExerciseRow(string? ExerciseId, string Name, string WeightBasis, string? Note, int CompletedSets, int TotalSets, List<SetRow> Sets);

    public sealed record LoadedExercise(SessionExercise Exercise, string WeightBasis, bool Timed, List<CompletedSet> Sets)
    {
        public IEnumerable<CompletedSet> Working => Sets.Where(set => !set.Warmup);
    }

    /// Every exercise of the workouts in order. The stored suggestions are long, so only a caller that shows them reads them.
    public async Task<ILookup<Guid, LoadedExercise>> Load(IReadOnlyCollection<Guid> sessionIds, bool withSuggestions, CancellationToken ct)
    {
        var exercises = await db.SessionExercises.AsNoTracking().Where(exercise => sessionIds.Contains(exercise.SessionId))
            .OrderBy(exercise => exercise.Position).WithoutSnapshots().ToListAsync(ct);
        var ids = exercises.Select(exercise => exercise.Id).ToList();
        var query = db.Sets.AsNoTracking().Where(set => ids.Contains(set.SessionExerciseId)).OrderBy(set => set.Position);
        var sets = (await (withSuggestions ? query : query.WithoutSnapshots()).ToListAsync(ct)).ToLookup(set => set.SessionExerciseId);
        var bases = await ExerciseWeightBasis.Read(db, exercises.Select(exercise => exercise.ExerciseId), ct);
        var timed = await CatalogService.TrackingModesFor(db, exercises.Select(exercise => exercise.ExerciseId), ct);
        return exercises.ToLookup(exercise => exercise.SessionId, exercise => new LoadedExercise(exercise,
            exercise.ExerciseId is { } id ? bases.GetValueOrDefault(id, WeightBases.Total) : WeightBases.Total,
            exercise.ExerciseId is { } known && timed.ContainsKey(known), [.. sets[exercise.Id]]));
    }

    public ExerciseRow Describe(LoadedExercise loaded)
    {
        var prescriptions = AiSetText.Prescriptions(loaded.Exercise.PrescriptionJson);
        var rows = new List<SetRow>(loaded.Sets.Count);
        string? lastReason = null;
        foreach (var set in loaded.Sets)
        {
            var prescription = prescriptions.ElementAtOrDefault(set.Position);
            // The suggestion fixed when the session started is the live recommendation for that set. Sets of one exercise
            // usually share a reason, which is said once; a set already done no longer needs it.
            var suggestion = AiSetText.Suggestion(set.SuggestionJson);
            var reason = set.Done || suggestion?.Reason == lastReason ? null : suggestion?.Reason;
            lastReason = reason ?? lastReason;
            rows.Add(new SetRow(set.Position + 1, set.WorkingSetOrdinal, set.Warmup, set.Done,
                AiToolUnits.Weight(set.WeightKg, context.WeightUnit), set.Reps,
                AiSetText.Reserve(set.Rir, set.Rpe, context.TrackRir), context.TrackRir ? set.Rpe : null, set.DurationSeconds,
                SetTechniques.Of(prescription), AiSetText.Target(prescription, loaded.Timed, context.TrackRir),
                AiToolUnits.Weight(suggestion?.SuggestedLoadKg, context.WeightUnit), suggestion?.SuggestedReps, reason));
        }
        return new ExerciseRow(loaded.Exercise.ExerciseId?.ToString(), loaded.Exercise.NameSnapshot, loaded.WeightBasis,
            AiToolText.Note(loaded.Exercise.Note, NoteLength), loaded.Working.Count(set => set.Done), loaded.Working.Count(), rows);
    }
}
