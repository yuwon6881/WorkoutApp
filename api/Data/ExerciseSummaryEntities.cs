namespace Workout.Api.Data;

/// One library exercise's work in one finished workout, derived from its completed sets so the
/// exercise details screen can chart, page and find records without reading every set ever
/// logged. It is a disposable cache: completed sets stay the record, `ExerciseSummaryStore`
/// rebuilds a workout's rows whenever that workout is marked pending, and a row written by an
/// older calculator (`Version`) is rebuilt before it is read.
public sealed class ExerciseSessionSummary
{
    public Guid UserId { get; set; }
    public Guid ExerciseId { get; set; }
    public Guid SessionId { get; set; }
    /// Copied from the workout so ranges and pages are read in one indexed order; any change to
    /// the workout marks it pending, which rewrites this copy.
    public DateTime FinishedAt { get; set; }
    public int Version { get; set; }
    /// The load model the workout was logged with, so records only read summaries matching the exercise's current model.
    public string LoadModel { get; set; } = Domain.LoadModels.External;
    /// Completed working sets; a row with none is kept only for the clearable-set count.
    public int WorkingSets { get; set; }
    /// Every set of the exercise in the workout, logged or not, warm-ups included.
    public int AllSets { get; set; }
    public double? Estimated1RmKg { get; set; }
    /// The record floor (Progression.PrEstimate1Rm): what the exercise's estimated-strength record
    /// is read from, so it agrees with record badges. Estimated1RmKg stays the honest chart point.
    public double? RecordEstimated1RmKg { get; set; }
    /// The heaviest straight set's comparable load and its reps.
    public double? BestLoadKg { get; set; }
    public int? BestLoadReps { get; set; }
    /// The set the history row reads as: the heaviest set, else the set with the most reps.
    public int? RowReps { get; set; }
    public string? RowRir { get; set; }
    public double? VolumeKg { get; set; }
    public bool Partial { get; set; }
    public double? LargestSetVolumeKg { get; set; }
    public int? MaxReps { get; set; }
    public int? MaxLoadedReps { get; set; }
    public double? ExternalLoadMaxKg { get; set; }
    public double? AddedLoadMaxKg { get; set; }
    public double? AssistanceMinKg { get; set; }
    public double? SystemLoadMaxKg { get; set; }
    /// The longest straight timed set, with the weight entered for it.
    public int? LongestHoldSeconds { get; set; }
    public double? LongestHoldWeightKg { get; set; }
    /// How hard that weight makes the hold, which settles two of equal length; see HoldRecords.Hardness.
    public double? LongestHoldHardnessKg { get; set; }
    /// The most weight a timed set was done with, and how long it lasted.
    public double? HeaviestHoldKg { get; set; }
    public int? HeaviestHoldSeconds { get; set; }
}

/// The workout's best qualifying set for one rep-max target (at least `Target` reps, close to
/// failure), so the lifetime rep maxes are one indexed read per target.
public sealed class ExerciseSessionRepBest
{
    public Guid UserId { get; set; }
    public Guid ExerciseId { get; set; }
    public Guid SessionId { get; set; }
    public int Target { get; set; }
    public DateTime FinishedAt { get; set; }
    public Guid SetId { get; set; }
    public double LoadKg { get; set; }
    public int Reps { get; set; }
    public string? Rir { get; set; }
}

/// A finished workout (or one that was finished) whose summaries must be rebuilt before the next
/// read. Written in the same transaction as the change, so no write path can leave a stale row.
public sealed class ExerciseSummaryPending
{
    public Guid UserId { get; set; }
    public Guid SessionId { get; set; }
}
