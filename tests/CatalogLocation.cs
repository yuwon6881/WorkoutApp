namespace Workout.Tests;

internal static class CatalogLocation
{
    // The test project copies the canonical seed beside its assembly, including custom artifact paths.
    public static string Path() => System.IO.Path.Combine(AppContext.BaseDirectory, "deploy", "exercises.json");
}
