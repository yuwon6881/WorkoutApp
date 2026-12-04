namespace Workout.Api.Domain;

public sealed class TrainingCheckIn
{
    public Guid UserId { get; set; }
    public DateOnly Date { get; set; }
    public decimal? SleepHours { get; set; }
    public int? Soreness { get; set; }
    public int? Energy { get; set; }
    public Guid Revision { get; set; }
}
