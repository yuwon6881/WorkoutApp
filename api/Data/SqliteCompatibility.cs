using System.Data;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Workout.Api.Data;

/// Development SQLite databases are created without EF migrations. Keep this additive capability
/// compatible with an existing database rather than requiring its programs to be deleted.
internal static class SqliteCompatibility
{
    /// `EnsureCreatedAsync` leaves an existing database alone, so a table added to the model later
    /// (such as `PreparedWorkouts`) would never appear. Create each missing table and its indexes from
    /// the model's own create script; existing tables and their rows are untouched.
    public static async Task EnsureMissingTables(AppDb db, CancellationToken ct)
    {
        if (!db.Database.IsSqlite()) return;
        var connection = db.Database.GetDbConnection();
        var openedHere = connection.State != ConnectionState.Open;
        if (openedHere) await connection.OpenAsync(ct);
        try
        {
            var existing = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            await using (var command = connection.CreateCommand())
            {
                command.CommandText = "SELECT name FROM sqlite_master WHERE type = 'table'";
                await using var rows = await command.ExecuteReaderAsync(ct);
                while (await rows.ReadAsync(ct)) existing.Add(rows.GetString(0));
            }
            var missing = db.Model.GetEntityTypes()
                .Select(type => type.GetTableName())
                .OfType<string>()
                .Where(table => !existing.Contains(table))
                .ToHashSet(StringComparer.OrdinalIgnoreCase);
            if (missing.Count == 0) return;
            var statements = db.Database.GenerateCreateScript()
                .Split(";", StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Where(statement => missing.Any(table => CreatesFor(statement, table)));
            foreach (var statement in statements)
            {
                await using var command = connection.CreateCommand();
                command.CommandText = statement;
                await command.ExecuteNonQueryAsync(ct);
            }
        }
        finally { if (openedHere) await connection.CloseAsync(); }
    }

    private static bool CreatesFor(string statement, string table) =>
        statement.StartsWith($"CREATE TABLE \"{table}\"", StringComparison.Ordinal) ||
        (statement.StartsWith("CREATE ", StringComparison.Ordinal) && statement.Contains("INDEX", StringComparison.Ordinal) &&
            statement.Contains($" ON \"{table}\"", StringComparison.Ordinal));

    public static async Task EnsureEffortCapability(AppDb db, CancellationToken ct)
    {
        if (!db.Database.IsSqlite()) return;
        var connection = db.Database.GetDbConnection();
        var openedHere = connection.State != ConnectionState.Open;
        if (openedHere) await connection.OpenAsync(ct);
        try
        {
            foreach (var (table, column, definition) in new[] {
                ("Templates", "RepeatGroup", "TEXT"),
                ("TemplateExercises", "RepeatRole", "TEXT"),
                ("Programs", "AllowUnspecifiedEffort", "INTEGER NOT NULL DEFAULT 0"),
                ("ExerciseSessionSummaries", "RecordEstimated1RmKg", "REAL"),
                ("ExerciseSessionSummaries", "LoadModel", "TEXT NOT NULL DEFAULT 'external'"),
                ("ExerciseSessionSummaries", "LongestHoldSeconds", "INTEGER"),
                ("ExerciseSessionSummaries", "LongestHoldWeightKg", "REAL"),
                ("ExerciseSessionSummaries", "LongestHoldHardnessKg", "REAL"),
                ("ExerciseSessionSummaries", "HeaviestHoldKg", "REAL"),
                ("ExerciseSessionSummaries", "HeaviestHoldSeconds", "INTEGER"),
                ("PersonalApiTokens", "CanCreatePrograms", "INTEGER NOT NULL DEFAULT 0"),
                ("Workouts", "ActiveExerciseId", "TEXT"),
                ("Workouts", "ActiveExerciseUpdatedAt", "TEXT")
            })
            {
                async Task<bool> HasColumn()
                {
                    await using var command = connection.CreateCommand();
                    command.CommandText = $"PRAGMA table_info({table})";
                    await using var rows = await command.ExecuteReaderAsync(ct);
                    while (await rows.ReadAsync(ct))
                        if (string.Equals(rows.GetString(1), column, StringComparison.OrdinalIgnoreCase)) return true;
                    return false;
                }

                if (await HasColumn()) continue;
                try
                {
                    await using var command = connection.CreateCommand();
                    command.CommandText = $"ALTER TABLE {table} ADD COLUMN {column} {definition}";
                    await command.ExecuteNonQueryAsync(ct);
                }
                catch (SqliteException error) when (error.SqliteErrorCode == 1)
                {
                    // Another development process may have added the column after our check.
                    if (!await HasColumn()) throw;
                }
            }
        }
        finally { if (openedHere) await connection.CloseAsync(); }
    }
}
