using Workout.Api.Data;

namespace Workout.Api.Services;

/// The versions a client compares before reusing an account resource it already holds.
/// Catalog and template payloads carry load steps resolved in the account unit, so a unit
/// switch alone must make the client fetch them again, and so must a workout open at a gym other than
/// the chosen one, whose steps they carry until it closes.
public sealed record ResourceVersions(string Catalog, string Programs, string Templates, string History = "")
{
    public static ResourceVersions For(ResourceGeneration generation, string unit, Guid? workoutGym = null)
    {
        var loads = $"{generation.ExerciseLoads}:{unit}{(workoutGym is { } gym ? $":{gym:N}" : "")}";
        return new ResourceVersions(
            $"{generation.CustomExercises}:{loads}",
            $"{generation.Programs}:{generation.Templates}",
            $"{generation.Templates}:{loads}",
            $"{generation.History}:{generation.Progress}");
    }
}
