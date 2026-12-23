using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using System.Collections.Concurrent;
using System.Data.Common;
using System.Runtime.CompilerServices;

namespace Workout.Api.Data;

// SQLite is for isolated local development/tests. Production serialization is database-wide.
public sealed class MutationLock : IAsyncDisposable
{
    // One gate for each SQLite database: tests running side by side on databases of their own must not
    // queue behind one another.
    private static readonly ConcurrentDictionary<string, SemaphoreSlim> FileGates = new(StringComparer.OrdinalIgnoreCase);
    private static readonly ConditionalWeakTable<DbConnection, SemaphoreSlim> MemoryGates = new();
    private static readonly ConditionalWeakTable<AppDb, ReadLock> ReadOwners = new();
    private IDbContextTransaction? transaction;
    private SemaphoreSlim? gate;
    private Guid? account;
    public static async Task<MutationLock> Acquire(AppDb db, Guid? user, CancellationToken ct)
    {
        var result = new MutationLock { account = user ?? db.CurrentUser };
        // A GET can repair an active program under its existing SQLite read
        // gate. Reuse that ownership instead of waiting on the same semaphore.
        if (db.Database.IsSqlite() && !ReadOwners.TryGetValue(db, out _))
        {
            var gate = GateFor(db);
            await gate.WaitAsync(ct);
            result.gate = gate;
        }
        try
        {
            result.transaction = await db.Database.BeginTransactionAsync(ct);
            if (!db.Database.IsSqlite())
            {
                var key = user == null ? 918273L : BitConverter.ToInt64(user.Value.ToByteArray());
                await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({key})", ct);
            }
            return result;
        }
        catch { await result.DisposeAsync(); throw; }
    }
    public async Task Commit(CancellationToken ct)
    {
        await transaction!.CommitAsync(ct);
        await transaction.DisposeAsync();
        transaction = null;
        // Callers build their response after commit. That read may rebuild derived records;
        // it must not wait on a SQLite gate still owned by this completed transaction.
        ReleaseGate();
        WorkoutChangeSignal.Notify(account);
    }
    public async ValueTask DisposeAsync()
    {
        if (transaction != null) await transaction.DisposeAsync();
        ReleaseGate();
    }

    public static async Task<IAsyncDisposable> AcquireRead(AppDb db, CancellationToken ct)
    {
        if (!db.Database.IsSqlite()) return NoopLock.Instance;
        var gate = GateFor(db);
        await gate.WaitAsync(ct);
        var owner = new ReadLock(db, gate);
        ReadOwners.Add(db, owner);
        return owner;
    }

    private void ReleaseGate()
    {
        gate?.Release();
        gate = null;
    }

    /// An in-memory database lives in its connection; every other one is known by its file.
    private static SemaphoreSlim GateFor(AppDb db)
    {
        var connection = db.Database.GetDbConnection();
        var source = new SqliteConnectionStringBuilder(connection.ConnectionString).DataSource;
        return source is "" or ":memory:"
            ? MemoryGates.GetValue(connection, _ => new SemaphoreSlim(1))
            : FileGates.GetOrAdd(source, _ => new SemaphoreSlim(1));
    }

    private sealed class ReadLock(AppDb db, SemaphoreSlim gate) : IAsyncDisposable
    {
        public ValueTask DisposeAsync()
        {
            ReadOwners.Remove(db);
            gate.Release();
            return ValueTask.CompletedTask;
        }
    }

    private sealed class NoopLock : IAsyncDisposable
    {
        public static readonly NoopLock Instance = new();
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }
}
