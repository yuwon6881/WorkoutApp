namespace Workout.Api.Domain;

public sealed class PersonalApiToken
{
    public Guid Id { get; init; }
    public Guid UserId { get; init; }
    public string Name { get; init; } = "";
    public string Hash { get; init; } = "";
    public DateTime CreatedAt { get; init; }
    public DateTime? ExpiresAt { get; init; }
    public DateTime? LastUsedAt { get; set; }
    /// Lets the token add custom exercises and new programs to the library. Never editing, activating or deleting.
    public bool CanCreatePrograms { get; init; }
}
