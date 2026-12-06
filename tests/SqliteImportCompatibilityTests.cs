using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Xunit;

namespace Workout.Tests;

public sealed class SqliteImportCompatibilityTests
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
        await SqliteImportCompatibility.EnsureEffortCapability(h.Db, default);
        await SqliteImportCompatibility.EnsureEffortCapability(h.Db, default);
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
        await SqliteImportCompatibility.EnsureMissingTables(h.Db, default);
        await SqliteImportCompatibility.EnsureMissingTables(h.Db, default);
        h.Db.PreparedWorkouts.Add(new PreparedWorkout { UserId = user.Id, ExpiresAt = DateTime.UtcNow.AddDays(1), SnapshotJson = "{}" });
        await h.Db.SaveChangesAsync();
        Assert.Equal(1, await h.Db.PreparedWorkouts.IgnoreQueryFilters().CountAsync());
        var indexes = await h.Db.Database.SqlQueryRaw<string>(
            "SELECT name AS \"Value\" FROM sqlite_master WHERE type = 'index' AND tbl_name = 'PreparedWorkouts'").ToListAsync();
        Assert.Contains(indexes, name => name.Contains("ExpiresAt"));
    }
}
