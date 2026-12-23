using Workout.Api.Domain;

namespace Workout.Api.Services;

/// One working set: its reps, or for a timed set its seconds.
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
    bool LoadIsHelp = false,
    int? Seconds = null);

/// The weight a record is held at, as the lifter entered it. No weight means the movement has
/// none to enter: a rep-only movement, or a plain bodyweight one.
internal sealed record RepPrLoad(string LoadModel, string ResistanceMode, double? LoadKg);

/// What one set holds: a rep record ("reps" with its count), the heaviest weight, or the longest hold.
public readonly record struct WorkoutLoadRecord(bool IsPr, string? Kind, int? Reps, bool Heaviest = false, bool Longest = false);

public sealed record WorkoutRepPrResult(
    Dictionary<Guid, (bool IsPr, string? Kind, int? Reps)> Exercises,
    Dictionary<Guid, WorkoutLoadRecord> Sets,
    Dictionary<(Guid, string), List<PreviousRepRecord>> PreviousByExercise,
    Dictionary<(Guid, string), List<PreviousHoldRecord>> HoldsByExercise);

/// The records read straight off the log, each against every earlier workout.
/// - Reps: more than ever at a weight already used in an earlier workout. They also have to beat every
///   set at a harder weight: 50 kg x 10 is no best after 60 kg x 12.
/// - Longest hold: the same rule for a timed set, in seconds.
/// - Heaviest weight: harder than any weight used before, whatever the reps. It belongs to the heaviest
///   set of the workout alone, not to each step on the way up.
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
        var sets = new Dictionary<Guid, WorkoutLoadRecord>();
        // A hold and a set of reps are different work even at one weight, so each keeps its own bests.
        var reps = new Dictionary<(Guid, string), BestByLoad>();
        var holds = new Dictionary<(Guid, string), BestByLoad>();
        foreach (var item in baseline ?? [])
        {
            var key = (item.ExerciseId, item.Name);
            foreach (var record in item.Records) Bests(reps, key).Add(new(record.LoadModel, record.ResistanceMode, record.LoadKg), record.Reps);
            foreach (var record in item.Holds ?? []) Bests(holds, key).Add(new(record.LoadModel, record.ResistanceMode, record.LoadKg), record.Seconds);
        }

        var sessions = exposures.GroupBy(x => new { x.SessionId, x.FinishedAt, x.StartedAt })
            .OrderBy(x => x.Key.FinishedAt).ThenBy(x => x.Key.StartedAt).ThenBy(x => x.Key.SessionId);
        foreach (var session in sessions)
            foreach (var exercise in session.GroupBy(x => x.ExerciseKey))
            {
                var ordered = exercise.OrderBy(x => x.ExercisePosition).ThenBy(x => x.Position).ThenBy(x => x.SetId).ToList();
                foreach (var set in ordered) sets[set.SetId] = default;
                Judge(ordered.Where(x => x.Seconds is null), x => x.Reps, Bests(reps, exercise.Key), sets, timed: false);
                Judge(ordered.Where(x => x.Seconds is not null), x => x.Seconds, Bests(holds, exercise.Key), sets, timed: true);

                foreach (var block in exercise.GroupBy(x => x.SessionExerciseId))
                {
                    var records = block.Select(x => sets[x.SetId]).Where(x => x.IsPr).ToList();
                    exercises[block.Key] = (records.Count > 0, records.Any(x => x.Kind == "reps") ? "reps" : null, records.Max(x => x.Reps));
                }
            }

        return new(exercises, sets,
            reps.Where(x => x.Value.Records.Count > 0).ToDictionary(x => x.Key, x => x.Value.Records
                .Select(r => new PreviousRepRecord(r.Load.LoadModel, r.Load.ResistanceMode, r.Load.LoadKg, r.Amount)).ToList()),
            holds.Where(x => x.Value.Records.Count > 0).ToDictionary(x => x.Key, x => x.Value.Records
                .Select(r => new PreviousHoldRecord(r.Load.LoadModel, r.Load.ResistanceMode, r.Load.LoadKg, r.Amount)).ToList()));
    }

    /// Marks one workout's sets of one exercise, all counted in reps or all in seconds, then adds them to its bests.
    private static void Judge(IEnumerable<WorkoutRepExposure> workout, Func<WorkoutRepExposure, int?> measure, BestByLoad earlier,
        Dictionary<Guid, WorkoutLoadRecord> marks, bool timed)
    {
        var today = new BestByLoad();
        var most = new List<(WorkoutRepExposure Set, RepPrLoad Load, int Amount)>();
        var heaviest = new List<(WorkoutRepExposure Set, RepPrLoad Load)>();
        foreach (var set in workout)
        {
            if (measure(set) is not (> 0 and var amount) || Load(set.LoadModel, set.ResistanceMode, set.WeightKg) is not { } load)
                continue;
            // The first workout at a weight sets the bar rather than beating one.
            if (earlier.Holds(load) && amount > Math.Max(earlier.Best(load, set.LoadIsHelp), today.Best(load, set.LoadIsHelp)))
                most.Add((set, load, amount));
            if (earlier.HoldsAnotherWeight(load) && earlier.Best(load, set.LoadIsHelp) == 0 && today.Best(load, set.LoadIsHelp) == 0)
                heaviest.Add((set, load));
            today.Add(load, amount);
        }
        earlier.Add(today);

        foreach (var (set, load, amount) in most)
        {
            // Each step up in reps is a rep record of its own, but only one hold can be the longest.
            if (timed && amount < today.Best(load, set.LoadIsHelp)) continue;
            marks[set.SetId] = timed ? new(true, null, null, Longest: true) : new(true, "reps", amount);
        }
        // Working up beats the old weight several times over; the last to do so went heaviest.
        foreach (var (set, _) in heaviest.GroupBy(x => (x.Load.LoadModel, x.Load.ResistanceMode)).Select(x => x.Last()))
            marks[set.SetId] = new(true, null, null, Heaviest: true);
    }

    private static BestByLoad Bests(Dictionary<(Guid, string), BestByLoad> history, (Guid, string) key)
        => history.TryGetValue(key, out var bests) ? bests : history[key] = new BestByLoad();

    /// The most reps, or seconds, done at each weight of one exercise. One weight is not always stored as
    /// the same kilograms (a pound entry was once rounded to a gram), so loads match within the progression
    /// tolerance rather than exactly.
    private sealed class BestByLoad
    {
        public List<(RepPrLoad Load, int Amount)> Records { get; } = [];

        public bool Holds(RepPrLoad load) => Records.Any(x => Same(x.Load, load));

        /// Whether a weight can be compared here: one was entered, and so was an earlier one of its kind.
        public bool HoldsAnotherWeight(RepPrLoad load) => load.LoadKg is not null && Records.Any(x => SameKind(x.Load, load) && x.Load.LoadKg is not null);

        /// The most at this weight or a harder one; zero when nothing that hard was ever done.
        public int Best(RepPrLoad load, bool loadIsHelp) => Records
            .Where(x => Same(x.Load, load) || SameKind(x.Load, load) && (loadIsHelp ? x.Load.LoadKg < load.LoadKg : x.Load.LoadKg > load.LoadKg))
            .Select(x => x.Amount).DefaultIfEmpty().Max();

        public void Add(RepPrLoad load, int amount)
        {
            var index = Records.FindIndex(x => Same(x.Load, load));
            if (index < 0) Records.Add((load, amount));
            else if (amount > Records[index].Amount) Records[index] = (Records[index].Load, amount);
        }

        public void Add(BestByLoad other)
        {
            foreach (var (load, amount) in other.Records) Add(load, amount);
        }

        private static bool SameKind(RepPrLoad left, RepPrLoad right)
            => left.LoadModel == right.LoadModel && left.ResistanceMode == right.ResistanceMode;

        private static bool Same(RepPrLoad left, RepPrLoad right)
            => SameKind(left, right) && ProgressionEvidence.SameLoad(left.LoadKg, right.LoadKg);
    }
}
