namespace Workout.Api.Endpoints;

/// The file import is gone, but an installed Android app keeps its own web files and reads this list while starting.
/// Leaving it out of the launch and bootstrap replies would stop those installations from opening.
internal static class RetiredImports
{
    public static readonly object[] None = [];
}
