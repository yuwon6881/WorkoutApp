using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

// Rebuilds hold one source batch and one aggregate per exercise, never all completed sets.
internal sealed class ProgressAccumulator(IReadOnlyList<ExerciseProgress> states, DateTime recentCutoff)
{
    /// Keyed as progression keys an exercise: by library id, or by normalized name when unlinked.
    /// A name snapshot changes over the years (a re-seeded catalog name, an imported spelling), and
    /// keying on it split one exercise into several entries with its sessions divided between them.
    private readonly Dictionary<(Guid, string), ExerciseAggregate> exercises = [];
    private int sessions, workingSets, trainingMinutes, weekSessions, weekWorkingSets;
    private double totalVolume, weekVolume;
    private bool hasVolume, hasWeekVolume;

    public void Add(IReadOnlyList<WorkoutSession> batch, IReadOnlyList<SessionExercise> rows, IReadOnlyList<CompletedSet> sets)
    {
        var sessionsById = batch.ToDictionary(x => x.Id);
        var setsByExercise = sets.ToLookup(x => x.SessionExerciseId);
        sessions += batch.Count;
        foreach (var session in batch)
        {
            var ended = session.FinishedAt!.Value;
            trainingMinutes += SessionDuration.Minutes(session, ended);
            if (ended >= recentCutoff) weekSessions++;
        }
        foreach (var group in rows.GroupBy(x => ProgressionService.Key(x.ExerciseId, x.NameSnapshot)))
        {
            // Batches arrive newest workout first, so the first sighting carries the newest name.
            if (!exercises.TryGetValue(group.Key, out var aggregate))
            {
                var newest = group.OrderByDescending(x => sessionsById[x.SessionId].FinishedAt).ThenBy(x => x.SessionId).First();
                exercises[group.Key] = aggregate = new ExerciseAggregate(newest.ExerciseId, newest.NameSnapshot);
            }
            aggregate.Sessions += group.Select(x => x.SessionId).Distinct().Count();
            foreach (var exercise in group)
            {
                var techniques = SetTechniques.ByPosition(exercise.PrescriptionJson);
                var session = sessionsById[exercise.SessionId];
                var recent = session.FinishedAt >= recentCutoff;
                BodyWeightSnapshot? bodyweight = null;
                if (!string.IsNullOrWhiteSpace(session.BodyWeightSnapshotJson))
                    try { bodyweight = Json.Read<BodyWeightSnapshot>(session.BodyWeightSnapshotJson); } catch (DomainException) { }
                foreach (var set in setsByExercise[exercise.Id])
                {
                    workingSets++;
                    if (recent) weekWorkingSets++;
                    // Timed work counts as a set, but seconds are neither reps nor load volume.
                    if (set.DurationSeconds is not null) continue;
                    var load = exercise.LoadModel == LoadModels.FullBodyweight ? set.SystemLoadKg
                        : exercise.LoadModel == LoadModels.External && set.SystemLoadKg is null && !IsExternalHelp(exercise, set) ? set.WeightKg : null;
                    if (load is { } value && set.Reps is { } reps)
                    {
                        var volume = value * reps;
                        hasVolume = true;
                        totalVolume += volume;
                        if (recent) { hasWeekVolume = true; weekVolume += volume; }
                    }
                    // A technique set is real work, so it stays in the set and volume totals above,
                    // but its load and reps are not straight-set strength.
                    if (SetTechniques.IsStrengthEvidence(techniques, set.Position))
                        aggregate.Add(exercise, set, session, bodyweight);
                    else
                        aggregate.AddVolume(exercise, set);
                }
            }
        }
    }

    public object Result() => new
    {
        sessions,
        exercises = exercises.Values.OrderByDescending(x => x.Sessions).Select(x => x.Result(states)).ToList(),
        totalVolumeKg = hasVolume ? (double?)totalVolume : null,
        workingSets, trainingMinutes, weekSessions,
        weekVolumeKg = hasWeekVolume ? (double?)weekVolume : null,
        weekWorkingSets
    };

    private static bool IsExternalHelp(SessionExercise exercise, CompletedSet set)
        => exercise.LoadModel == LoadModels.External && ResistanceVariant.LoadIsHelp(exercise.LoadModel, set.ResistanceMode, exercise.NameSnapshot);

    private sealed class ExerciseAggregate(Guid? id, string name)
    {
        public int Sessions;
        private int externalCount, bodyweightCount;
        private bool hasExternalVolume;
        private double externalVolume;
        private double? heaviest, added, assistance, system, estimate, latestEstimate, relative;
        private int? heaviestReps, repPr;
        private DateTime? latestEstimateAt;
        private Guid? latestEstimateSession;

        public void AddVolume(SessionExercise exercise, CompletedSet set)
        {
            if (exercise.LoadModel == LoadModels.External && set.SystemLoadKg is null && !IsExternalHelp(exercise, set) && set.WeightKg is { } load)
            {
                externalCount++;
                if (set.Reps is { } reps)
                {
                    hasExternalVolume = true;
                    externalVolume += load * reps;
                }
            }
            if (exercise.LoadModel == LoadModels.FullBodyweight) bodyweightCount++;
        }

        public void Add(SessionExercise exercise, CompletedSet set, WorkoutSession session, BodyWeightSnapshot? snapshot)
        {
            AddVolume(exercise, set);
            if (set.Reps is { } reps) repPr = Math.Max(repPr ?? reps, reps);
            if (IsExternalHelp(exercise, set))
            {
                if (set.WeightKg is { } help) assistance = Math.Min(assistance ?? help, help);
                return;
            }
            if (exercise.LoadModel == LoadModels.External && set.SystemLoadKg is null && set.WeightKg is { } load)
            {
                if (heaviest == null || load > heaviest || load == heaviest && (set.Reps ?? int.MinValue) > (heaviestReps ?? int.MinValue))
                { heaviest = load; heaviestReps = set.Reps; }
            }
            if (exercise.LoadModel == LoadModels.FullBodyweight)
            {
                if (set.SystemLoadKg is { } systemLoad) system = Math.Max(system ?? systemLoad, systemLoad);
                if (set.WeightKg is { } weight && set.ResistanceMode == ResistanceModes.Added) added = Math.Max(added ?? weight, weight);
                if (set.WeightKg is { } reduction && set.ResistanceMode == ResistanceModes.Assistance) assistance = Math.Min(assistance ?? reduction, reduction);
                if (Progression.Estimate1Rm(set.SystemLoadKg, set.Reps, set.Rpe, set.Rir) is { } strength)
                {
                    estimate = Math.Max(estimate ?? strength, strength);
                    if (latestEstimateAt == null || session.FinishedAt > latestEstimateAt)
                    {
                        latestEstimateAt = session.FinishedAt;
                        latestEstimateSession = session.Id;
                        latestEstimate = strength;
                    }
                    else if (latestEstimateSession == session.Id)
                        latestEstimate = Math.Max(latestEstimate!.Value, strength);
                    if (snapshot?.ReferenceKg is { } reference && reference > 0)
                        relative = Math.Max(relative ?? strength / reference, strength / reference);
                }
            }
        }

        public object Result(IReadOnlyList<ExerciseProgress> states)
        {
            var key = ProgressionService.Key(id, name);
            var state = states.FirstOrDefault(x => x.ExerciseId == key.ExerciseId && x.NameKey == key.NameKey);
            return new
            {
                exerciseId = id, exercise = name, sessions = Sessions,
                heaviestKg = heaviest, heaviestReps, volumeKg = hasExternalVolume ? (double?)externalVolume : null,
                estimatedMaxKg = bodyweightCount > 0 ? estimate : externalCount > 0 ? state?.TrendE1rmKg : null,
                lastEstimatedMaxKg = bodyweightCount > 0 ? latestEstimate : externalCount > 0 ? state?.LastE1rmKg : null,
                externalLoadPrKg = heaviest, addedLoadPrKg = added, assistanceReductionPrKg = assistance, systemLoadPrKg = system,
                repPr, estimatedSystemLoadMaxKg = estimate, relativeStrength = relative
            };
        }
    }
}
