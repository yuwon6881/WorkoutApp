using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed partial class WorkoutService
{
    public async Task<SessionView> Save(Guid id, SessionInput input, CancellationToken ct)
    {
        var requestHash = Fingerprint(input);
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        var session = await db.Workouts.SingleOrDefaultAsync(w => w.Id == id, ct);
        Validation.Require(session != null, "That workout no longer exists.", 404);
        var sessionRow = session!;
        var replay = await ReplayWorkoutMutation(id, input.IdempotencyId, "workout.save", requestHash, ct);
        if (replay is not null)
        {
            await gate.Commit(ct);
            return replay;
        }

        Validation.Text(input.Note, 4000, "Workout notes");
        Validation.Require(input.Exercises is { Count: <= 40 }, "A workout can have at most 40 exercises.");
        var trackingModes = await CatalogService.TrackingModesFor(db, input.Exercises.Select(row => row.ExerciseId), ct);
        foreach (var exercise in input.Exercises)
        {
            Validation.Name(exercise.NameSnapshot, "Exercise name", 160);
            Validation.Text(exercise.Note, 1000, "Exercise notes");
            Validation.ExerciseRestSeconds(exercise.RestSeconds);
            Validation.Prescriptions(exercise.Prescription, timed: exercise.ExerciseId is { } idWithMode && trackingModes.ContainsKey(idWithMode));
            Validation.Require(exercise.Sets is { Count: <= 24 }, "An exercise can have at most 24 sets.");
            Validation.Substitutions(exercise.Substitutions);
            foreach (var set in exercise.Sets)
            {
                Validation.LoggedSet(set.WeightKg, set.Reps, set.Rpe, set.Done, set.Warmup, set.DurationSeconds);
                ValidateActualRir(set.Rir, set.Rpe);
                WorkoutSetValidation.Tracking(exercise.ExerciseId is { } trackingId && trackingModes.ContainsKey(trackingId),
                    set.Reps, set.DurationSeconds, set.Rpe, set.Rir, set.Done);
                Validation.Require(set.ResistanceMode is null || ResistanceModes.All.Contains(set.ResistanceMode), "Unknown resistance mode.");
            }
        }
        await catalog.RequireAllActive(input.Exercises.Select(exercise => exercise.ExerciseId), ct);

        Validation.Require(sessionRow.Active, "This workout is already saved to your history.", 409);
        TemplateService.RequireFresh(input.Revision, sessionRow.Revision);
        sessionRow.Note = input.Note?.Trim() ?? ""; sessionRow.Revision++;

        var existing = await db.SessionExercises.Where(e => e.SessionId == id).ToListAsync(ct);
        var existingIds = existing.Select(e => e.Id).ToList();
        var oldSets = await db.Sets.Where(s => existingIds.Contains(s.SessionExerciseId)).ToListAsync(ct);
        var exerciseIds = input.Exercises.Select(e => e.Id).OfType<Guid>().ToList();
        var setIds = input.Exercises.SelectMany(e => e.Sets).Select(s => s.Id).OfType<Guid>().ToList();
        Validation.Require(!exerciseIds.Contains(Guid.Empty) && exerciseIds.Distinct().Count() == exerciseIds.Count,
            "Workout exercise IDs must be unique and nonempty.");
        Validation.Require(!setIds.Contains(Guid.Empty) && setIds.Distinct().Count() == setIds.Count,
            "Workout set IDs must be unique and nonempty.");
        // Row keys include the account ID, so another account can independently use the same
        // UUID. Check collisions under the existing account lock and keep query filters in place.
        if (exerciseIds.Any(value => !existingIds.Contains(value)))
            Validation.Require(!await db.SessionExercises.AnyAsync(row => row.SessionId != id && exerciseIds.Contains(row.Id), ct),
                "A workout exercise ID is already used in another workout. Re-add the exercise and retry.", 422);
        var currentSetIds = oldSets.Select(set => set.Id).ToHashSet();
        var newSetIds = setIds.Where(setId => !currentSetIds.Contains(setId)).ToList();
        if (newSetIds.Count > 0)
            Validation.Require(!await db.Sets.AnyAsync(row => newSetIds.Contains(row.Id), ct),
                "A workout set ID is already used in another workout. Re-add the set and retry.", 422);
        var stableIds = exerciseIds.Count > 0 || setIds.Count > 0;
        var existingById = existing.ToDictionary(e => e.Id);
        var oldSetsById = oldSets.ToDictionary(s => s.Id);
        var legacySuggestions = existing.SelectMany(e => oldSets.Where(s => s.SessionExerciseId == e.Id).Select(s => (Key: ProgressionService.Key(e.ExerciseId, e.NameSnapshot), s.Position, Set: s)))
            .GroupBy(x => (x.Key, x.Position)).ToDictionary(g => g.Key, g => g.First().Set);
        var usedExercises = new HashSet<Guid>();
        var usedSets = new HashSet<Guid>();

        var catalogModels = await catalog.LoadModelsFor(input.Exercises.Select(e => e.ExerciseId), ct);
        var position = 0;
        foreach (var exercise in input.Exercises)
        {
            var loadModel = exercise.ExerciseId is { } catalogId ? catalogModels.GetValueOrDefault(catalogId, LoadModels.External) : LoadModels.External;
            var key = ProgressionService.Key(exercise.ExerciseId, exercise.NameSnapshot.Trim());
            // Older clients can identify an existing exercise through its set IDs alone.
            var rowId = exercise.Id ?? exercise.Sets.Select(set => set.Id is { } setId
                ? oldSetsById.GetValueOrDefault(setId)?.SessionExerciseId : null).FirstOrDefault(parent => parent is not null);
            var row = rowId is { } exerciseId && existingById.TryGetValue(exerciseId, out var stableExercise)
                ? stableExercise
                : stableIds ? null : existing.Where(candidate => !usedExercises.Contains(candidate.Id))
                    .FirstOrDefault(candidate => ProgressionService.Key(candidate.ExerciseId, candidate.NameSnapshot) == key);
            if (row is not null && (row.ExerciseId != exercise.ExerciseId ||
                row.ExerciseId is null && !string.Equals(row.NameSnapshot, exercise.NameSnapshot.Trim(), StringComparison.OrdinalIgnoreCase)))
                Validation.Require(!oldSets.Any(set => set.SessionExerciseId == row.Id && set.Done),
                    "An exercise with logged sets cannot be replaced.", 409);
            row ??= new SessionExercise { Id = exercise.Id ?? Guid.NewGuid(), UserId = sessionRow.UserId, SessionId = id };
            Validation.Require(usedExercises.Add(row.Id), "Each workout exercise can be saved only once.");
            row.ExerciseId = exercise.ExerciseId; row.Position = position++;
            row.NameSnapshot = exercise.NameSnapshot.Trim(); row.Note = exercise.Note?.Trim() ?? "";
            row.PrescriptionJson = Json.Write(exercise.Prescription);
            row.SequenceGroup = exercise.SequenceGroup?.Trim() ?? "";
            row.RestSeconds = exercise.RestSeconds;
            row.SubstitutionsJson = Json.Write((exercise.Substitutions ?? []).Take(Validation.MaxSubstitutions).Select(s => s.Trim()).ToList());
            row.LoadModel = loadModel;
            row.SourceTemplateExerciseId = exercise.SourceTemplateExerciseId ?? row.SourceTemplateExerciseId;
            row.SourceSlotKey = exercise.SourceSlotKey ?? row.SourceSlotKey;
            row.SourcePhaseId = exercise.SourcePhaseId ?? row.SourcePhaseId;
            row.SourcePage = exercise.SourcePage ?? row.SourcePage;
            if (string.IsNullOrWhiteSpace(row.ProgressionJson)) row.ProgressionJson = "";
            if (row.UserId == sessionRow.UserId && !existingById.ContainsKey(row.Id)) db.SessionExercises.Add(row);
            var setsForRow = oldSets.Where(set => set.SessionExerciseId == row.Id).ToDictionary(set => set.Id);
            var setPosition = 0;
            var workingOrdinal = 0;
            foreach (var set in exercise.Sets)
            {
                var old = set.Id is { } setId && setsForRow.TryGetValue(setId, out var stableSet)
                    ? stableSet
                    : stableIds ? null : legacySuggestions.GetValueOrDefault((key, setPosition));
                var resistanceMode = set.Warmup ? WarmupResistanceMode(loadModel, exercise.NameSnapshot) : ResolveResistanceMode(loadModel, exercise.NameSnapshot);
                var enteredLoad = set.WeightKg;
                Validation.Require(old is not null || set.Id is null || !oldSetsById.ContainsKey(set.Id.Value),
                    "That set ID belongs to another exercise.", 422);
                var updated = old ?? new CompletedSet
                {
                    Id = set.Id ?? Guid.NewGuid(), UserId = sessionRow.UserId, SessionExerciseId = row.Id, SuggestionJson = ""
                };
                updated.SessionExerciseId = row.Id; updated.Position = setPosition++; updated.WeightKg = enteredLoad;
                updated.Reps = set.Reps; updated.DurationSeconds = set.DurationSeconds; updated.Rpe = set.Rpe; updated.Rir = set.Rir; updated.Done = set.Done; updated.Warmup = set.Warmup;
                updated.WorkingSetOrdinal = set.Warmup ? null : ++workingOrdinal;
                updated.ResistanceMode = resistanceMode;
                updated.SystemLoadKg = ComputeSystemLoad(sessionRow, loadModel, resistanceMode, enteredLoad);
                usedSets.Add(updated.Id);
                if (!oldSetsById.ContainsKey(updated.Id)) db.Sets.Add(updated);
            }
        }
        if (input.Rest is { } rest)
        {
            var action = rest.Action?.Trim().ToLowerInvariant() ?? "";
            Validation.Require(RestActions.Contains(action), "Rest action must be start, extend, shorten, skip, pause, or resume.");
            ApplyRestTransition(sessionRow, action, rest.Seconds, rest.Generation, rest.OriginDeviceId, RestTime(rest.OccurredAt, sessionRow));
        }
        db.Sets.RemoveRange(oldSets.Where(set => !usedSets.Contains(set.Id)));
        db.SessionExercises.RemoveRange(existing.Where(exercise => !usedExercises.Contains(exercise.Id)));
        await RecordWorkoutMutation(input.IdempotencyId, id, "workout.save", requestHash, ct, receiptChecked: true);
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return await Get(id, ct);
    }
}
