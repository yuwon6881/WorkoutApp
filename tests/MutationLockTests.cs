using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Xunit;

namespace Workout.Tests;

public sealed class MutationLockTests
{
    [Fact]
    public async Task Sqlite_read_can_repair_state_without_reacquiring_its_own_gate()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        await using var first = Context(connection);
        await using var second = Context(connection);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var read = await MutationLock.AcquireRead(first, timeout.Token);
        await using (var mutation = await MutationLock.Acquire(first, Guid.NewGuid(), timeout.Token))
            await mutation.Commit(timeout.Token);
        var competingRead = MutationLock.AcquireRead(second, timeout.Token);
        Assert.False(competingRead.IsCompleted);
        await read.DisposeAsync();
        await using var resumedRead = await competingRead;
    }

    [Fact]
    public async Task Requests_on_one_database_file_wait_for_each_other_and_other_databases_do_not()
    {
        var path = Path.Combine(Path.GetTempPath(), $"mutation-lock-{Guid.NewGuid():N}.db");
        await using var holder = File(path);
        await using var sameFile = File(path);
        await using var otherFile = File(path + "-other");
        await using var inMemory = File(":memory:");
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        var held = await MutationLock.AcquireRead(holder, timeout.Token);

        await using (await MutationLock.AcquireRead(otherFile, timeout.Token)) { }
        await using (await MutationLock.AcquireRead(inMemory, timeout.Token)) { }
        var competingRead = MutationLock.AcquireRead(sameFile, timeout.Token);
        Assert.False(competingRead.IsCompleted);

        await held.DisposeAsync();
        await using var resumedRead = await competingRead;
    }

    private static AppDb Context(SqliteConnection connection) => new(new DbContextOptionsBuilder<AppDb>().UseSqlite(connection).Options);

    private static AppDb File(string path) => new(new DbContextOptionsBuilder<AppDb>().UseSqlite("Data Source=" + path).Options);
}
