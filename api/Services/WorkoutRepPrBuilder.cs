using Workout.Api.Domain;

namespace Workout.Api.Services;

internal sealed record WorkoutRepExposure(
    Guid SessionId,
    DateTime FinishedAt,
    DateTime StartedAt,
    (Guid, string) ExerciseKey,
    Guid SessionExerciseId,
    Guid SetId,
    int Position,
    string LoadModel,
    string ResistanceMode,
    double? WeightKg,
    int? Reps,
    int ExercisePosition = 0,
    bool LoadIsHelp = false);

/// The weight a rep record is held at, as the lifter entered it. No weight means the movement has
/// none to enter: a rep-only movement, or a plain bodyweight one.
internal sealed record RepPrLoad(string LoadModel, string ResistanceMode, double? LoadKg);

public sealed record WorkoutRepPrResult(
    Dictionary<Guid, (bool IsPr, string? Kind, int? Reps)> Exercises,
    Dictionary<Guid, (bool IsPr, string? Kind, int? Reps)> Sets,
    Dictionary<(Guid, string), List<PreviousRepRecord>> PreviousByExercise);

/// A rep record is more reps than ever before at a weight already used in an earlier workout. The
/// reps also have to beat every set at a harder weight: 50 kg x 10 is no best after 60 kg x 12.
/// Mirrored for the open workout by checkLivePr in web/src/lib/livePr.ts.
internal static class WorkoutRepPrBuilder
{
    /// Null when the weight is unknown, which can neither set a record nor raise the bar. A
    /// bodyweight set compares by what was added or taken off, never by the lifter's own weight,
    /// which moves a little every day and is not always known.
    public static RepPrLoad? Load(string loadModel, string resistanceMode, double? weightKg)
    {
        if (loadModel is LoadModels.RepsOnly or LoadModels.BodyweightContextOnly
            || loadModel == LoadModels.FullBodyweight && resistanceMode == ResistanceModes.Bodyweight)
            return new(loadModel, resistanceMode, null);
        return weightKg is { } weight ? new(loadModel, resistanceMode, Math.Round(weight, 4)) : null;
    }

    public static WorkoutRepPrResult Build(IEnumerable<WorkoutRepExposure> exposures, IReadOnlyList<WorkoutRepBaseline>? baseline = null)
    {
        var exercises = new Dictionary<Guid, (bool IsPr, string? Kind, int? Reps)>();
        var sets = new Dictionary<Guid, (bool IsPr, string? Kind, int? Reps)>();
        var history = new Dictionary<(Guid, string), RepsByLoad>();
        foreach (var item in baseline ?? [])
        {
            var stored = history[(item.ExerciseId, item.Name)] = new RepsByLoad();
            foreach (var record in item.Records) stored.Add(new(record.LoadModel, record.ResistanceMode, record.LoadKg), record.Reps);
        }

        var sessions = exposures.GroupBy(x => new { x.SessionId, x.FinishedAt, x.StartedAt })
            .OrderBy(x => x.Key.FinishedAt).ThenBy(x => x.Key.StartedAt).ThenBy(x => x.Key.SessionId);
        foreach (var session in sessions)
            foreach (var exercise in session.GroupBy(x => x.ExerciseKey))
            {
                if (!history.TryGetValue(exercise.Key, out var earlier)) history[exercise.Key] = earlier = new RepsByLoad();
                var today = new RepsByLoad();
                var setPrs = new Dictionary<Guid, int>();
                foreach (var set in exercise.OrderBy(x => x.ExercisePosition).ThenBy(x => x.Position).ThenBy(x => x.SetId))
                {
                    if (set.Reps is not (> 0 and var reps) || Load(set.LoadModel, set.ResistanceMode, set.WeightKg) is not { } load)
                        continue;
                    // The first workout at a weight sets the bar rather than beating one.
                    if (earlier.Holds(load) && reps > Math.Max(earlier.Best(load, set.LoadIsHelp), today.Best(load, set.LoadIsHelp)))
                        setPrs[set.SetId] = reps;
                    today.Add(load, reps);
                }
                earlier.Add(today);

                foreach (var block in exercise.GroupBy(x => x.SessionExerciseId))
                {
                    var records = block.Where(x => setPrs.ContainsKey(x.SetId)).Select(x => setPrs[x.SetId]).ToList();
                    exercises[block.Key] = records.Count > 0 ? (true, "reps", records.Max()) : (false, null, null);
                }
                foreach (var set in exercise)
                    sets[set.SetId] = setPrs.TryGetValue(set.SetId, out var reps) ? (true, "reps", reps) : (false, null, null);
            }

        return new(exercises, sets, history.Where(x => x.Value.Records.Count > 0).ToDictionary(x => x.Key, x => x.Value.Records));
    }

    /// The most reps done at each weight of one exercise. One weight is not always stored as the same
    /// kilograms (a pound entry was once rounded to a gram), so loads match within the progression
    /// tolerance rather than exactly.
    private sealed class RepsByLoad
    {
        public List<PreviousRepRecord> Records { get; } = [];

        public bool Holds(RepPrLoad load) => Records.Any(x => Same(x, load));

        /// The most reps at this weight or a harder one; zero when there are none.
        public int Best(RepPrLoad load, bool loadIsHelp) => Records
            .Where(x => Same(x, load) || SameKind(x, load) && (loadIsHelp ? x.LoadKg < load.LoadKg : x.LoadKg > load.LoadKg))
            .Select(x => x.Reps).DefaultIfEmpty().Max();

        public void Add(RepPrLoad load, int reps)
        {
            var index = Records.FindIndex(x => Same(x, load));
            if (index < 0) Records.Add(new(load.LoadModel, load.ResistanceMode, load.LoadKg, reps));
            else if (reps > Records[index].Reps) Records[index] = Records[index] with { Reps = reps };
        }

        public void Add(RepsByLoad other)
        {
            foreach (var record in other.Records) Add(new(record.LoadModel, record.ResistanceMode, record.LoadKg), record.Reps);
        }

        private static bool SameKind(PreviousRepRecord record, RepPrLoad load)
            => record.LoadModel == load.LoadModel && record.ResistanceMode == load.ResistanceMode;

        private static bool Same(PreviousRepRecord record, RepPrLoad load)
            => SameKind(record, load) && ProgressionEvidence.SameLoad(record.LoadKg, load.LoadKg);
    }
}
