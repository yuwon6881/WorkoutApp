namespace Workout.Api.Data;

/// A workout finished on the watch that changed its plan and still has to be asked about: the watch cannot
/// show which later workouts match, so the phone asks the next time it is opened. Id is the workout's own,
/// the row leaves with that workout, and any answer removes it, so it is asked once across all devices.
public sealed class WorkoutPlanReview : OwnedRecord
{
    /// A change older than this is no longer worth asking about.
    public const int AskWithinDays = 14;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    /// The exercises as they stood before the finish left out what was never logged.
    public string SnapshotJson { get; set; } = "";
}
