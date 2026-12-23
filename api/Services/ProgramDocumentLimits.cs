using Workout.Api.Domain;

namespace Workout.Api.Services;

internal static class ProgramDocumentLimits
{
    public const int Version = 2;
    public const int MaxBytes = 8 * 1024 * 1024;
    public const int MaxDays = 400;
    public const int MaxWeek = 104;
    public const int MaxSetsPerExercise = 24;
    public const int MaxNamesPerMatch = 50;
    public const int MaxNameLength = 160;
    public const int MaxCandidates = 5;
    public const int MaxErrors = 100;
    public const int MaxRir = 10;
    public const int MaxCycleDays = ProgramLimits.MaxDaysPerWeek;
}
