using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed partial class WorkoutService
{
    /// Return up to thirty completed exposures per
    /// working-set ordinal, matching catalog id or normalized unresolved name. Warm-ups are
    /// excluded before legacy ordinals are assigned.
    public async Task<Dictionary<int, List<SetExposure>>> PreviousExposures(Guid? exerciseId, string name, CancellationToken ct,
        Guid? gymProfileId = null, IReadOnlyList<SetPrescription>? plan = null)
    {
        var batch = await PreviousExposuresBatch([new(exerciseId, name, plan)], ct, gymProfileId);
        var key = (exerciseId, exerciseId is null ? CatalogService.Normalize(name) : "");
        return batch.GetValueOrDefault(key) ?? [];
    }

    /// The most recent sessions each exercise's history reads, matching the per-ordinal cap below.
    private const int ExposureSessions = 30;

    /// A movement whose history is read, and the sets it is read for.
    private sealed record HistoryRequest(Guid? ExerciseId, string Name, IReadOnlyList<SetPrescription>? Plan = null);

    /// Loads all planned exercise histories with a bounded set of database reads. Only exercise
    /// rows holding a completed working set are history: a slot left in the program but skipped,
    /// or a row in a workout where the movement was not done, must not push real sets out of the
    /// thirty sessions read. Machines and cables read the workouts done at the workout's own gym, or
    /// at the gym in use when no workout names one, and start from another gym only where that one
    /// has nothing to start a planned set from (`WorkoutService.OtherGymHistory.cs`).
    private async Task<Dictionary<(Guid? ExerciseId, string NameKey), Dictionary<int, List<SetExposure>>>> PreviousExposuresBatch(
        IEnumerable<HistoryRequest> requested, CancellationToken ct, Guid? gymProfileId = null)
    {
        var planned = requested.ToLookup(x => (x.ExerciseId, NameKey: CatalogService.Normalize(x.Name)), x => x.Plan);
        var requests = planned.Select(x => x.Key).ToList();
        if (requests.Count == 0) return [];
        var ids = requests.Where(x => x.ExerciseId is not null).Select(x => x.ExerciseId!.Value).Distinct().ToList();
        var names = requests.Where(x => x.ExerciseId is null).Select(x => x.NameKey).ToHashSet(StringComparer.Ordinal);
        var query = db.SessionExercises.AsNoTracking().Join(db.Workouts.AsNoTracking().Where(w => w.FinishedAt != null),
            e => e.SessionId, w => w.Id, (e, w) => new ExposureRow
            {
                Id = e.Id, SessionId = e.SessionId, ExerciseId = e.ExerciseId, NameSnapshot = e.NameSnapshot,
                PrescriptionJson = e.PrescriptionJson, Position = e.Position, FinishedAt = w.FinishedAt, GymProfileId = w.GymProfileId
            })
            .Where(x => db.Sets.Any(s => s.SessionExerciseId == x.Id && s.Done && !s.Warmup));
        var matches = new List<PreviousExposureMatch>();
        var scoped = ids.Count == 0 ? [] : await GymScopedIds(ids, ct);
        // An unlinked machine or cable exercise, named as one, is held to its gym like a linked one.
        var scopedNames = names.Where(GymScopedHistory.AppliesToName).ToHashSet(StringComparer.Ordinal);
        var gym = scoped.Count == 0 && scopedNames.Count == 0 ? null : gymProfileId ?? await GymProfiles.ActiveId(db, ct);
        if (ids.Count > 0)
        {
            await AddCatalogMatches(matches, [.. ids.Where(id => !scoped.Contains(id))], query, ct);
            // With no gym there is no machine history to match; a null filter would read the
            // workouts of deleted gyms instead.
            if (gym is { } activeGym)
                await AddCatalogMatches(matches, [.. ids.Where(scoped.Contains)], query.Where(x => x.GymProfileId == activeGym), ct);
        }
        if (names.Count > 0)
            await AddNameMatches(matches, names, scopedNames, query, gym, ct);
        var histories = await ReadExposures(matches, ct);
        var unstarted = requests
            .Where(key => key.ExerciseId is { } id ? scoped.Contains(id) : scopedNames.Contains(key.NameKey))
            .Select(key => (key.ExerciseId, NameKey: key.ExerciseId is null ? key.NameKey : "", Plans: planned[key]))
            .Where(request => NeedsAnotherGym(histories.GetValueOrDefault((request.ExerciseId, request.NameKey)), request.Plans))
            .Select(request => (request.ExerciseId, request.NameKey)).Distinct().ToList();
        if (unstarted.Count > 0) await AddOtherGymHistory(histories, unstarted, query, gym, ct);
        return histories;
    }

    /// Every completed working set of the matched exercise rows, newest session first, by the place it
    /// held among its row's working sets.
    private async Task<Dictionary<(Guid? ExerciseId, string NameKey), Dictionary<int, List<SetExposure>>>> ReadExposures(
        List<PreviousExposureMatch> matches, CancellationToken ct)
    {
        var matchIds = matches.Select(x => (Guid)x.Id).ToList();
        if (matchIds.Count == 0) return [];
        var sets = await db.Sets.AsNoTracking().Where(s => matchIds.Contains(s.SessionExerciseId) && s.Done && !s.Warmup)
            .OrderBy(s => s.Position).ToListAsync(ct);
        var setsByExercise = sets.ToLookup(set => set.SessionExerciseId);
        var output = new Dictionary<(Guid? ExerciseId, string NameKey), Dictionary<int, List<SetExposure>>>();
        foreach (var group in matches.GroupBy(x => x.ExerciseId is { } id ? (Guid?)(id) : null))
        {
            foreach (var match in group.OrderByDescending(x => x.FinishedAt).ThenBy(x => x.SessionId).ThenBy(x => x.Position))
            {
                var key = (match.ExerciseId, match.ExerciseId is null ? CatalogService.Normalize(match.NameSnapshot) : "");
                if (!output.TryGetValue(key, out var exposures)) { exposures = []; output[key] = exposures; }
                var legacyOrdinal = 0;
                var prescriptions = Json.Read<List<SetPrescription>>(match.PrescriptionJson);
                var rowSets = setsByExercise[match.Id].ToArray();
                var rowExposures = rowSets.Select(set => ReadExposure(match, set, prescriptions.ElementAtOrDefault(set.Position))).ToArray();
                // Each set remembers how hard the sets before it were pushed, so a dip caused by an
                // all-out earlier set is not read as this set getting weaker.
                var earlier = new List<SetEffort>();
                for (var index = 0; index < rowSets.Length; index++)
                {
                    var set = rowSets[index];
                    var exposure = rowExposures[index];
                    var ordinal = set.WorkingSetOrdinal ?? ++legacyOrdinal;
                    if (set.WorkingSetOrdinal is not null) legacyOrdinal = Math.Max(legacyOrdinal, ordinal);
                    var before = ProgressionFatigue.Before(earlier);
                    var laterReserve = ProgressionLaterSets.Reserve(exposure, rowExposures.Skip(index + 1));
                    var stronger = ProgressionLaterSets.Stronger(exposure, rowExposures.Skip(index + 1));
                    if (laterReserve is null)
                        earlier.Add(new SetEffort(exposure.Rir, exposure.Rpe, exposure.TargetRir, exposure.TargetRpe));
                    var list = exposures.GetValueOrDefault(ordinal);
                    if (list is null) { list = []; exposures[ordinal] = list; }
                    // The same movement twice in one session (a top set and its back-off rows) keeps
                    // both: the policy picks the one whose prescription matches the set it plans.
                    if (list.Any(previous => previous.SessionId == match.SessionId && previous.SessionExerciseId == match.Id)) continue;
                    if (list.Select(previous => previous.SessionId).Distinct().Count() >= 30 &&
                        list.All(previous => previous.SessionId != match.SessionId)) continue;
                    list.Add(exposure with { PriorOvershoot = before.Overshoot, PriorReserve = before.Reserve, LaterReserve = laterReserve, LaterStronger = stronger });
                }
            }
        }
        return output;
    }

    private static SetExposure ReadExposure(PreviousExposureMatch match, CompletedSet set, SetPrescription? prescription)
    {
        var suggestion = ReadOptional<SetProgressionSuggestion>(set.SuggestionJson);
        var open = prescription is not null && Progression.HasOpenReps(prescription.RepsText);
        return new SetExposure(match.SessionId, match.FinishedAt!.Value, set.WeightKg, set.Reps, set.Rpe,
            set.SystemLoadKg, set.ResistanceMode, set.Rir, open ? null : prescription?.RepMin, open ? null : prescription?.RepMax,
            prescription?.TargetRpe, prescription?.Rir, suggestion?.IsRepRangeTransition == true,
            prescription is not null, SetTechniques.Of(prescription)) { SessionExerciseId = match.Id };
    }

    /// Keep the shared read bounded for long histories. A sparse exercise gets a targeted fill of
    /// its newest thirty sessions only when the recent window may not hold them; ordinary starts
    /// stay at one query without relying on provider-specific window-function translation.
    private static async Task AddCatalogMatches(List<PreviousExposureMatch> matches, List<Guid> ids, IQueryable<ExposureRow> query,
        CancellationToken ct)
    {
        if (ids.Count == 0) return;
        var window = Math.Min(4800, Math.Max(120, ids.Count * 120));
        var catalogMatches = await Newest(query.Where(x => x.ExerciseId != null && ids.Contains(x.ExerciseId.Value)))
            .Take(window).ToListAsync(ct);
        // A window that came back short already holds every exposure. A full one may have cut its
        // oldest session part-way, so that session never counts toward an exercise's thirty.
        var windowFull = catalogMatches.Count == window;
        Guid? cut = windowFull ? catalogMatches[^1].SessionId : null;
        foreach (var id in ids)
        {
            var rows = catalogMatches.Where(x => x.ExerciseId == id).ToList();
            var complete = rows.Select(x => x.SessionId).Where(session => session != cut).Distinct().Count();
            var selected = complete >= ExposureSessions || !windowFull
                ? NewestSessions(rows)
                : await NewestSessions(query.Where(x => x.ExerciseId == id), ct);
            matches.AddRange(selected.Select(Match));
        }
    }

    /// Unlinked rows carry only a written name, and the normalized name key cannot be computed
    /// in SQL. Instead of judging a fixed recent window of every unlinked exercise (where sixty
    /// other entries, or another gym's, hid an exercise's whole history), page back through a
    /// narrow projection until each requested name has its thirty sessions or history runs out.
    /// Names in <paramref name="heldToGym"/> count only rows done at <paramref name="gym"/>.
    private static async Task AddNameMatches(List<PreviousExposureMatch> matches, HashSet<string> names, HashSet<string> heldToGym,
        IQueryable<ExposureRow> query, Guid? gym, CancellationToken ct)
    {
        var found = names.ToDictionary(name => name, _ => new List<Guid>(), StringComparer.Ordinal);
        var selectedIds = new List<Guid>();
        const int page = 500;
        var unlinked = Newest(query.Where(x => x.ExerciseId == null))
            .Select(x => new { x.Id, x.SessionId, x.NameSnapshot, x.GymProfileId });
        for (var offset = 0; found.Values.Any(sessions => sessions.Count < ExposureSessions); offset += page)
        {
            var rows = await unlinked.Skip(offset).Take(page).ToListAsync(ct);
            foreach (var row in rows)
            {
                var key = CatalogService.Normalize(row.NameSnapshot);
                if (!found.TryGetValue(key, out var sessions)) continue;
                if (heldToGym.Contains(key) && (gym is not { } gymId || row.GymProfileId != gymId)) continue;
                if (!sessions.Contains(row.SessionId))
                {
                    // Rows arrive newest session first, so a full list has already kept every row
                    // of its thirty sessions and can skip the older ones.
                    if (sessions.Count >= ExposureSessions) continue;
                    sessions.Add(row.SessionId);
                }
                selectedIds.Add(row.Id);
            }
            if (rows.Count < page) break;
        }
        if (selectedIds.Count == 0) return;
        foreach (var chunk in selectedIds.Chunk(500))
            matches.AddRange((await query.Where(x => chunk.Contains(x.Id)).ToListAsync(ct)).Select(Match));
    }

    /// Newest finished workout first, with ties broken the same way on every read.
    private static IQueryable<ExposureRow> Newest(IQueryable<ExposureRow> rows)
        => rows.OrderByDescending(x => x.FinishedAt).ThenBy(x => x.SessionId).ThenBy(x => x.Position);

    /// Every row of the newest thirty sessions, so a movement done twice in one workout does not
    /// spend two of them.
    private static List<ExposureRow> NewestSessions(List<ExposureRow> newestFirst)
    {
        var keep = newestFirst.Select(x => x.SessionId).Distinct().Take(ExposureSessions).ToHashSet();
        return newestFirst.Where(x => keep.Contains(x.SessionId)).ToList();
    }

    private static async Task<List<ExposureRow>> NewestSessions(IQueryable<ExposureRow> rows, CancellationToken ct)
    {
        var sessions = await rows.GroupBy(x => new { x.SessionId, x.FinishedAt })
            .Select(group => group.Key).OrderByDescending(x => x.FinishedAt).ThenBy(x => x.SessionId)
            .Take(ExposureSessions).Select(x => x.SessionId).ToListAsync(ct);
        return sessions.Count == 0 ? [] : await Newest(rows.Where(x => sessions.Contains(x.SessionId))).ToListAsync(ct);
    }

    private static PreviousExposureMatch Match(ExposureRow x)
        => new(x.Id, x.SessionId, x.ExerciseId, x.NameSnapshot, x.PrescriptionJson, x.Position, x.FinishedAt, x.GymProfileId);

    private async Task<HashSet<Guid>> GymScopedIds(List<Guid> ids, CancellationToken ct)
    {
        var shared = await CatalogMetadata.Read(db, ct);
        var scoped = new HashSet<Guid>();
        var missing = new List<Guid>();
        foreach (var id in ids)
        {
            if (shared.TryGetValue(id, out var seed))
            {
                if (GymScopedHistory.Applies(seed.Equipment)) scoped.Add(id);
            }
            else missing.Add(id);
        }
        if (missing.Count == 0) return scoped;
        var custom = await db.CustomExercises.AsNoTracking().Where(x => missing.Contains(x.Id)).Select(x => new { x.Id, x.Equipment }).ToListAsync(ct);
        foreach (var row in custom)
            if (GymScopedHistory.Applies(row.Equipment)) scoped.Add(row.Id);
        return scoped;
    }

    private sealed class ExposureRow
    {
        public Guid Id { get; init; }
        public Guid SessionId { get; init; }
        public Guid? ExerciseId { get; init; }
        public string NameSnapshot { get; init; } = "";
        public string PrescriptionJson { get; init; } = "";
        public int Position { get; init; }
        public DateTime? FinishedAt { get; init; }
        public Guid? GymProfileId { get; init; }
    }

    private sealed record PreviousExposureMatch(Guid Id, Guid SessionId, Guid? ExerciseId, string NameSnapshot,
        string PrescriptionJson, int Position, DateTime? FinishedAt, Guid? GymProfileId);
}
