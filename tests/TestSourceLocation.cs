using System.Runtime.CompilerServices;

namespace Workout.Tests;

internal static class TestSourceLocation
{
    // Source-contract tests need the live checkout even when MSBuild puts binaries elsewhere.
    public static string RepositoryRoot([CallerFilePath] string source = "")
    {
        foreach (var start in new[] { AppContext.BaseDirectory, Path.GetDirectoryName(source) })
        {
            if (string.IsNullOrEmpty(start)) continue;
            for (var directory = new DirectoryInfo(start); directory is not null; directory = directory.Parent)
                if (File.Exists(Path.Combine(directory.FullName, "WorkoutApp.slnx")) &&
                    Directory.Exists(Path.Combine(directory.FullName, "api", "Services")))
                    return directory.FullName;
        }
        throw new DirectoryNotFoundException("WorkoutApp repository root was not found.");
    }
}
