using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Xunit;

namespace Workout.Tests;

public sealed class SqliteCompatibilityTests
{
    [Fact]
    public async Task Adds_the_effort_capability_to_an_existing_sqlite_database_without_losing_programs()
    {
        await using var h = await Harness.Create();
        var user = await h.SignIn();
        var oldImportId = Guid.NewGuid();
        var program = new TrainingProgram { UserId = user.Id, Name = "Existing program", SourceImportId = oldImportId };
        h.Db.Programs.Add(program);
        await h.Db.SaveChangesAsync();
        await h.Db.Database.ExecuteSqlRawAsync("ALTER TABLE \"Programs\" DROP COLUMN \"AllowUnspecifiedEffort\"");
        await SqliteCompatibility.EnsureEffortCapability(h.Db, default);
        await SqliteCompatibility.EnsureEffortCapability(h.Db, default);
        h.Db.ChangeTracker.Clear();
        var restored = await h.Db.Programs.SingleAsync(item => item.Id == program.Id);
        Assert.Equal("Existing program", restored.Name);
        Assert.Equal(oldImportId, restored.SourceImportId);
        Assert.False(restored.AllowUnspecifiedEffort);
    }

    [Fact]
    public async Task Adds_a_table_added_since_an_existing_sqlite_database_was_created()
    {
        await using var h = await Harness.Create();
        var user = await h.SignIn();
        await h.Db.Database.ExecuteSqlRawAsync("DROP TABLE \"PreparedWorkouts\"");
        await SqliteCompatibility.EnsureMissingTables(h.Db, default);
        await SqliteCompatibility.EnsureMissingTables(h.Db, default);
        h.Db.PreparedWorkouts.Add(new PreparedWorkout { UserId = user.Id, ExpiresAt = DateTime.UtcNow.AddDays(1), SnapshotJson = "{}" });
        await h.Db.SaveChangesAsync();
        Assert.Equal(1, await h.Db.PreparedWorkouts.IgnoreQueryFilters().CountAsync());
        var indexes = await h.Db.Database.SqlQueryRaw<string>(
            "SELECT name AS \"Value\" FROM sqlite_master WHERE type = 'index' AND tbl_name = 'PreparedWorkouts'").ToListAsync();
        Assert.Contains(indexes, name => name.Contains("ExpiresAt"));
    }

    [Fact]
    public async Task Adds_load_model_to_existing_exercise_session_summaries_without_losing_rows()
    {
        await using var h = await Harness.Create();
        var user = await h.SignIn();
        var session = new WorkoutSession { UserId = user.Id, Name = "Existing", StartedAt = DateTime.UtcNow.AddHours(-1), FinishedAt = DateTime.UtcNow };
        h.Db.Workouts.Add(session);
        var summary = new ExerciseSessionSummary
        {
            UserId = user.Id,
            ExerciseId = Guid.NewGuid(),
            SessionId = session.Id,
            FinishedAt = DateTime.UtcNow,
            Version = 4,
            LoadModel = Workout.Api.Domain.LoadModels.FullBodyweight,
            WorkingSets = 1,
            AllSets = 1
        };
        h.Db.ExerciseSessionSummaries.Add(summary);
        await h.Db.SaveChangesAsync();
        await h.Db.Database.ExecuteSqlRawAsync("ALTER TABLE \"ExerciseSessionSummaries\" DROP COLUMN \"LoadModel\"");
        await SqliteCompatibility.EnsureEffortCapability(h.Db, default);
        await SqliteCompatibility.EnsureEffortCapability(h.Db, default);
        h.Db.ChangeTracker.Clear();
        var restored = await h.Db.ExerciseSessionSummaries.SingleAsync(item => item.SessionId == summary.SessionId);
        Assert.Equal(Workout.Api.Domain.LoadModels.External, restored.LoadModel);
    }
}
