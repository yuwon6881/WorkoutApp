using Microsoft.EntityFrameworkCore;

namespace Workout.Api.Data;

/// Marks every finished workout a save touches as needing its exercise summaries rebuilt. It runs
/// inside SaveChanges, so every write path is covered without each service remembering to.
internal static class ExerciseSummaryPendingWriter
{
    /// Read before the save, while deleted exercise rows and sets can still be traced to their
    /// workout. A workout that was finished before this save counts too: un-finishing or deleting
    /// it must remove its summaries.
    public static async Task<List<(Guid UserId, Guid SessionId)>> Affected(AppDb db, CancellationToken ct)
    {
        var changed = db.ChangeTracker.Entries()
            .Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted).ToList();
        var output = new HashSet<(Guid, Guid)>();
        foreach (var entry in changed.Where(e => e.Entity is WorkoutSession))
        {
            var workout = (WorkoutSession)entry.Entity;
            var wasFinished = entry.State != EntityState.Added &&
                entry.OriginalValues.GetValue<DateTime?>(nameof(WorkoutSession.FinishedAt)) != null;
            if (workout.FinishedAt != null || wasFinished) output.Add((workout.UserId, workout.Id));
        }
        var rows = changed.Where(e => e.Entity is SessionExercise).Select(e => (SessionExercise)e.Entity).ToList();
        var sets = changed.Where(e => e.Entity is CompletedSet).Select(e => (CompletedSet)e.Entity).ToList();
        if (rows.Count == 0 && sets.Count == 0) return [.. output];
        // Indexed once: every Entries() call re-runs change detection, so a lookup per set would
        // make a large save (an import, a restored history) quadratic.
        var trackedRows = db.ChangeTracker.Entries<SessionExercise>().ToList()
            .GroupBy(x => x.Entity.Id).ToDictionary(x => x.Key, x => x.First().Entity.SessionId);
        var trackedWorkouts = db.ChangeTracker.Entries<WorkoutSession>().ToList()
            .GroupBy(x => x.Entity.Id).ToDictionary(x => x.Key, x => x.First());
        foreach (var user in rows.Select(x => x.UserId).Concat(sets.Select(x => x.UserId)).Distinct())
        {
            var sessionIds = rows.Where(x => x.UserId == user).Select(x => x.SessionId).ToHashSet();
            var untracedRows = new HashSet<Guid>();
            foreach (var set in sets.Where(x => x.UserId == user))
            {
                if (trackedRows.TryGetValue(set.SessionExerciseId, out var parentSession)) sessionIds.Add(parentSession);
                else untracedRows.Add(set.SessionExerciseId);
            }
            // A live set patch already holds its open workout: settle it from memory, no query.
            var unknown = new List<Guid>();
            foreach (var sessionId in sessionIds)
            {
                if (!trackedWorkouts.TryGetValue(sessionId, out var workout)) unknown.Add(sessionId);
                else if (workout.Entity.FinishedAt != null || workout.State != EntityState.Added &&
                    workout.OriginalValues.GetValue<DateTime?>(nameof(WorkoutSession.FinishedAt)) != null)
                    output.Add((user, sessionId));
            }
            if (unknown.Count == 0 && untracedRows.Count == 0) continue;
            var finished = await (from workout in db.Workouts.IgnoreQueryFilters()
                where workout.UserId == user && workout.FinishedAt != null
                where unknown.Contains(workout.Id) || db.SessionExercises.IgnoreQueryFilters()
                    .Any(row => row.UserId == user && row.SessionId == workout.Id && untracedRows.Contains(row.Id))
                select workout.Id).ToListAsync(ct);
            foreach (var sessionId in finished) output.Add((user, sessionId));
        }
        return [.. output];
    }

    /// Written in the save's own transaction, after its rows, so a committed change always has its
    /// marker and a rolled-back one never leaves one behind.
    public static async Task Write(AppDb db, IReadOnlyList<(Guid UserId, Guid SessionId)> sessions, CancellationToken ct)
    {
        // A few hundred markers per statement keep a restored or imported history to a handful of round trips.
        foreach (var chunk in sessions.Chunk(250))
        {
            var values = string.Join(", ", chunk.Select((_, index) => $"({{{index * 2}}}, {{{index * 2 + 1}}})"));
            var parameters = chunk.SelectMany(row => new object[] { row.UserId, row.SessionId }).ToArray();
            // Only generated parameter placeholders are spliced in; every value travels as a parameter.
#pragma warning disable EF1002
            await db.Database.ExecuteSqlRawAsync($"""
                INSERT INTO "ExerciseSummaryPending" ("UserId", "SessionId") VALUES {values}
                ON CONFLICT ("UserId", "SessionId") DO NOTHING
                """, parameters, ct);
#pragma warning restore EF1002
        }
    }
}
