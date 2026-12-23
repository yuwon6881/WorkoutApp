using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;

namespace Workout.Api.Services;

/// Keeps the per-workout exercise summaries current. Every save that touches a finished workout
/// marks it pending in the same transaction (`ExerciseSummaryPendingWriter`), and every summary
/// read first rebuilds what is pending, so a reader never trusts a row its workout has outgrown.
/// The migration marks all existing history pending, so the first read after deploy (or the
/// `--backfill-read-models` run) builds an account's summaries once.
internal static class ExerciseSummaryStore
{
    private const int BatchSessions = 200;

    /// Brings the signed-in account's summaries up to date. With an exercise, its rows written by
    /// an older calculator are rebuilt as well.
    public static async Task Refresh(AppDb db, Guid? exerciseId, CancellationToken ct)
    {
        if (exerciseId is { } id)
        {
            var outdated = await db.ExerciseSessionSummaries.AsNoTracking()
                .Where(x => x.ExerciseId == id && x.Version != ExerciseSessionSummaryBuilder.Version)
                .Select(x => x.SessionId).Distinct().ToListAsync(ct);
            if (outdated.Count > 0)
                await ExerciseSummaryPendingWriter.Write(db, [.. outdated.Select(session => (db.CurrentUser!.Value, session))], ct);
        }
        while (await db.PendingExerciseSummaries.AsNoTracking().AnyAsync(ct))
            if (await RebuildBatch(db, ct) == 0) return;
    }

    /// Rebuilds up to one batch of pending workouts. Under the account's mutation lock, so a save
    /// cannot change a workout between it being read here and its marker being cleared; a caller
    /// already inside a transaction (and so holding that lock) rebuilds inside its own.
    private static async Task<int> RebuildBatch(AppDb db, CancellationToken ct)
    {
        var gate = db.Database.CurrentTransaction is null ? await MutationLock.Acquire(db, db.CurrentUser, ct) : null;
        try
        {
            var sessions = await db.PendingExerciseSummaries.AsNoTracking().OrderBy(x => x.SessionId)
                .Select(x => x.SessionId).Take(BatchSessions).ToListAsync(ct);
            if (sessions.Count == 0)
            {
                if (gate is not null) await gate.Commit(ct);
                return 0;
            }
            var results = await Build(db, sessions, ct);
            await db.ExerciseSessionSummaries.Where(x => sessions.Contains(x.SessionId)).ExecuteDeleteAsync(ct);
            await db.ExerciseSessionRepBests.Where(x => sessions.Contains(x.SessionId)).ExecuteDeleteAsync(ct);
            await db.PendingExerciseSummaries.Where(x => sessions.Contains(x.SessionId)).ExecuteDeleteAsync(ct);
            db.ExerciseSessionSummaries.AddRange(results.Select(x => x.Summary));
            db.ExerciseSessionRepBests.AddRange(results.SelectMany(x => x.RepBests));
            await db.SaveChangesAsync(ct);
            // Rows are re-added on the next rebuild of the same workout; a tracked copy would clash.
            foreach (var entry in db.ChangeTracker.Entries().Where(e => e.Entity is ExerciseSessionSummary or ExerciseSessionRepBest).ToList())
                entry.State = EntityState.Detached;
            if (gate is not null) await gate.Commit(ct);
            return sessions.Count;
        }
        finally
        {
            if (gate is not null) await gate.DisposeAsync();
        }
    }

    /// Fresh summaries for the given workouts: one per library exercise in each finished one. A
    /// workout no longer finished, or no longer there, gets none.
    private static async Task<List<ExerciseSessionSummaryBuilder.Result>> Build(AppDb db, List<Guid> sessions, CancellationToken ct)
    {
        var finished = await db.Workouts.AsNoTracking().Where(w => sessions.Contains(w.Id) && w.FinishedAt != null)
            .Select(w => new { w.Id, w.FinishedAt }).ToDictionaryAsync(w => w.Id, w => w.FinishedAt!.Value, ct);
        if (finished.Count == 0) return [];
        var finishedIds = finished.Keys.ToList();
        var rows = await db.SessionExercises.AsNoTracking()
            .Where(x => finishedIds.Contains(x.SessionId) && x.ExerciseId != null)
            .Select(x => new ExerciseSessionSummaryBuilder.Row(x.Id, x.SessionId, x.ExerciseId!.Value, x.NameSnapshot, x.LoadModel, x.PrescriptionJson))
            .ToListAsync(ct);
        var sets = new List<ExerciseSessionSummaryBuilder.Set>();
        foreach (var chunk in rows.Select(x => x.Id).Chunk(1000))
            sets.AddRange(await db.Sets.AsNoTracking().Where(s => chunk.Contains(s.SessionExerciseId))
                .Select(s => new ExerciseSessionSummaryBuilder.Set(s.Id, s.SessionExerciseId, s.Done, s.Warmup, s.DurationSeconds,
                    s.Position, s.WeightKg, s.SystemLoadKg, s.Reps, s.Rpe, s.Rir, s.ResistanceMode))
                .ToListAsync(ct));
        var setsByRow = sets.ToLookup(x => x.SessionExerciseId);
        var user = db.CurrentUser!.Value;
        return rows.GroupBy(x => (x.SessionId, x.ExerciseId))
            .Select(group => ExerciseSessionSummaryBuilder.Build(user, group.Key.ExerciseId, group.Key.SessionId,
                finished[group.Key.SessionId], group.ToList(), group.SelectMany(row => setsByRow[row.Id]).ToList()))
            .ToList();
    }
}
