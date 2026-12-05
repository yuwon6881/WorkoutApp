namespace Workout.Api.Data;

public sealed class PreparedWorkout : OwnedRecord
{
    public DateTime ExpiresAt { get; set; }
    public string SnapshotJson { get; set; } = "";
}
