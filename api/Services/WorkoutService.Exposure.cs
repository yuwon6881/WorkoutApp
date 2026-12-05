using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed partial class WorkoutService
{
    /// Return up to thirty completed exposures per
    /// working-set ordinal, matching catalog id or normalized unresolved name. Warm-ups are
    /// excluded before legacy ordinals are assigned.
    public async Task<Dictionary<int, List<SetExposure>>> PreviousExposures(Guid? exerciseId, string name, CancellationToken ct)
    {
        var batch = await PreviousExposuresBatch([(exerciseId, name)], ct);
        var key = (exerciseId, exerciseId is null ? CatalogService.Normalize(name) : "");
        return batch.GetValueOrDefault(key) ?? [];
    }

    /// Loads all planned exercise histories with one bounded set of database reads. Catalog IDs
    /// use a per-key top-30 query; unresolved names retain the legacy recent-60 matching rule.
    /// Machines and cables read only workouts done at the active gym, which a workout cannot
    /// change while open, so it is also the gym the open workout records.
    private async Task<Dictionary<(Guid? ExerciseId, string NameKey), Dictionary<int, List<SetExposure>>>> PreviousExposuresBatch(
        IEnumerable<(Guid? ExerciseId, string Name)> requested, CancellationToken ct)
    {
        var requests = requested.Select(x => (x.ExerciseId, NameKey: CatalogService.Normalize(x.Name))).Distinct().ToList();
        if (requests.Count == 0) return [];
        var ids = requests.Where(x => x.ExerciseId is not null).Select(x => x.ExerciseId!.Value).Distinct().ToList();
        var names = requests.Where(x => x.ExerciseId is null).Select(x => x.NameKey).ToHashSet(StringComparer.Ordinal);
        var query = db.SessionExercises.AsNoTracking().Join(db.Workouts.AsNoTracking().Where(w => w.FinishedAt != null),
            e => e.SessionId, w => w.Id, (e, w) => new ExposureRow
            {
                Id = e.Id, SessionId = e.SessionId, ExerciseId = e.ExerciseId, NameSnapshot = e.NameSnapshot,
                PrescriptionJson = e.PrescriptionJson, Position = e.Position, FinishedAt = w.FinishedAt, GymProfileId = w.GymProfileId
            });
        var matches = new List<PreviousExposureMatch>();
        if (ids.Count > 0)
        {
            var scoped = await GymScopedIds(ids, ct);
            var gym = scoped.Count == 0 ? null : await GymProfiles.ActiveId(db, ct);
            await AddCatalogMatches(matches, [.. ids.Where(id => !scoped.Contains(id))], query, ct);
            // With no gym there is no machine history to match; a null filter would read the
            // workouts of deleted gyms instead.
            if (gym is { } activeGym)
                await AddCatalogMatches(matches, [.. ids.Where(scoped.Contains)], query.Where(x => x.GymProfileId == activeGym), ct);
        }
        if (names.Count > 0)
        {
            // An unlinked machine or cable exercise, named as one, is held to its gym like a linked one.
            var scopedNames = names.Where(GymScopedHistory.AppliesToName).ToHashSet(StringComparer.Ordinal);
            var nameGym = scopedNames.Count == 0 ? null : await GymProfiles.ActiveId(db, ct);
            var unresolvedMatches = await query.Where(x => x.ExerciseId == null).OrderByDescending(x => x.FinishedAt)
                .Take(Math.Min(600, Math.Max(60, names.Count * 60))).ToListAsync(ct);
            matches.AddRange(unresolvedMatches.Where(x => names.Contains(CatalogService.Normalize(x.NameSnapshot)) &&
                    (!scopedNames.Contains(CatalogService.Normalize(x.NameSnapshot)) || nameGym is { } gymId && x.GymProfileId == gymId))
                .Select(x => new PreviousExposureMatch(x.Id, x.SessionId, x.ExerciseId, x.NameSnapshot, x.PrescriptionJson, x.Position, x.FinishedAt)));
        }
        var matchIds = matches.Select(x => (Guid)x.Id).ToList();
        if (matchIds.Count == 0) return [];
        var sets = await db.Sets.AsNoTracking().Where(s => matchIds.Contains(s.SessionExerciseId) && s.Done && !s.Warmup)
            .OrderBy(s => s.Position).ToListAsync(ct);
        var setsByExercise = sets.ToLookup(set => set.SessionExerciseId);
        var output = new Dictionary<(Guid? ExerciseId, string NameKey), Dictionary<int, List<SetExposure>>>();
        foreach (var group in matches.GroupBy(x => x.ExerciseId is { } id ? (Guid?)(id) : null))
        {
            foreach (var match in group.OrderByDescending(x => x.FinishedAt).ThenBy(x => x.Position))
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
                    var floor = ProgressionEvidence.LaterRepFloor(exposure, rowExposures.Skip(index + 1));
                    if (floor is null)
                        earlier.Add(new SetEffort(exposure.Rir, exposure.Rpe, exposure.TargetRir, exposure.TargetRpe));
                    var list = exposures.GetValueOrDefault(ordinal);
                    if (list is null) { list = []; exposures[ordinal] = list; }
                    // The same movement twice in one session (a top set and its back-off rows) keeps
                    // both: the policy picks the one whose prescription matches the set it plans.
                    if (list.Any(previous => previous.SessionId == match.SessionId && previous.SessionExerciseId == match.Id)) continue;
                    if (list.Select(previous => previous.SessionId).Distinct().Count() >= 30 &&
                        list.All(previous => previous.SessionId != match.SessionId)) continue;
                    list.Add(exposure with { PriorOvershoot = before.Overshoot, PriorReserve = before.Reserve, LaterRepFloor = floor });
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

    /// Compatibility helper used by exports and older callers: the newest completed working sets
    /// are returned in ordinal order.
    public async Task<List<CompletedSet>> Previous(Guid? exerciseId, string name, CancellationToken ct)
    {
        var histories = await PreviousExposures(exerciseId, name, ct);
        return histories.OrderBy(pair => pair.Key).SelectMany(pair => pair.Value.Take(1).Select(exposure => new CompletedSet
        {
            WeightKg = exposure.LoadKg, Reps = exposure.Reps, Rpe = exposure.Rpe, SystemLoadKg = exposure.SystemLoadKg,
            ResistanceMode = exposure.ResistanceMode, Done = true, Warmup = false, WorkingSetOrdinal = pair.Key
        })).ToList();
    }

    /// Keep the shared read bounded for long histories. A sparse exercise gets a targeted top-30
    /// fill only when it did not appear in the recent window; ordinary starts stay at one query
    /// without relying on provider-specific window-function translation.
    private static async Task AddCatalogMatches(List<PreviousExposureMatch> matches, List<Guid> ids, IQueryable<ExposureRow> query,
        CancellationToken ct)
    {
        if (ids.Count == 0) return;
        var window = Math.Min(4800, Math.Max(120, ids.Count * 120));
        var catalogMatches = await query.Where(x => x.ExerciseId != null && ids.Contains(x.ExerciseId.Value))
            .OrderByDescending(x => x.FinishedAt).Take(window).ToListAsync(ct);
        // A window that came back short already holds every exposure, so a sparse exercise
        // only needs its own read when older history may lie beyond the window.
        var windowFull = catalogMatches.Count == window;
        foreach (var id in ids)
        {
            var selected = catalogMatches.Where(x => x.ExerciseId == id).Take(30).ToList();
            if (selected.Count < 30 && windowFull)
            {
                selected = await query.Where(x => x.ExerciseId == id).OrderByDescending(x => x.FinishedAt).Take(30).ToListAsync(ct);
            }
            matches.AddRange(selected.Select(x => new PreviousExposureMatch(x.Id, x.SessionId, x.ExerciseId, x.NameSnapshot, x.PrescriptionJson, x.Position, x.FinishedAt)));
        }
    }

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
        string PrescriptionJson, int Position, DateTime? FinishedAt);
}
