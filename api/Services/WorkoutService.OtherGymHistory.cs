using Workout.Api.Domain;

namespace Workout.Api.Services;

/// Machine and cable history belongs to the gym it was done at: the same exercise is another machine
/// elsewhere, and its number there is no progress here. The first time at a gym that left every set
/// blank, though the lifter knew the movement well, so a set this gym has nothing for starts from the
/// gym it was last done at. The first workout here replaces that.
public sealed partial class WorkoutService
{
    /// Whether a planned set has nothing at this gym to start from. A drop set, myo-rep or partials set
    /// starts from the straight-set load, so straight sets here are enough for it; pause and tempo sets
    /// keep a load of their own.
    private static bool NeedsAnotherGym(Dictionary<int, List<SetExposure>>? here, IEnumerable<IReadOnlyList<SetPrescription>?> plans)
    {
        var done = TechniquesDone(here);
        return plans.SelectMany(plan => plan is null ? [null] : plan.Where(set => !set.Warmup).Select(SetTechniques.Of))
            .Any(technique => HasNoStart(technique, done));
    }

    private static bool HasNoStart(string? technique, HashSet<string?> done)
        => !done.Contains(technique) && (technique is null or SetTechniques.Pause or SetTechniques.Tempo || !done.Contains(null));

    /// The techniques with a set a load can be read from (null for straight sets).
    private static HashSet<string?> TechniquesDone(Dictionary<int, List<SetExposure>>? history)
        => (history?.Values ?? Enumerable.Empty<List<SetExposure>>()).SelectMany(exposures => exposures)
            .Where(set => set.LoadKg is not null || set.ResistanceMode is ResistanceModes.Bodyweight or ResistanceModes.RepsOnly)
            .Select(set => set.Technique).ToHashSet();

    /// Adds, for each technique this gym has nothing for, the sets done at the gym that last trained it.
    /// Only one gym is read per technique, so a run of sets never mixes two machines.
    private async Task AddOtherGymHistory(Dictionary<(Guid? ExerciseId, string NameKey), Dictionary<int, List<SetExposure>>> histories,
        List<(Guid? ExerciseId, string NameKey)> unstarted, IQueryable<ExposureRow> query, Guid? gym, CancellationToken ct)
    {
        var elsewhere = gym is { } here ? query.Where(x => x.GymProfileId == null || x.GymProfileId != here) : query;
        var matches = new List<PreviousExposureMatch>();
        await AddCatalogMatches(matches, [.. unstarted.Where(key => key.ExerciseId is not null).Select(key => key.ExerciseId!.Value)], elsewhere, ct);
        var names = unstarted.Where(key => key.ExerciseId is null).Select(key => key.NameKey).ToHashSet(StringComparer.Ordinal);
        if (names.Count > 0) await AddNameMatches(matches, names, [], elsewhere, null, ct);
        if (matches.Count == 0) return;

        var gymOf = matches.DistinctBy(match => match.SessionId).ToDictionary(match => match.SessionId, match => match.GymProfileId);
        var found = await ReadExposures(matches, ct);
        foreach (var key in unstarted)
        {
            if (!found.TryGetValue(key, out var away)) continue;
            if (!histories.TryGetValue(key, out var own)) histories[key] = own = [];
            var done = TechniquesDone(own);
            var read = away.Values.SelectMany(exposures => exposures).GroupBy(set => set.Technique)
                .Where(sets => HasNoStart(sets.Key, done))
                .Select(sets => (Technique: sets.Key, Gym: gymOf[sets.MaxBy(set => set.CompletedAt)!.SessionId])).ToList();
            foreach (var (ordinal, exposures) in away)
            {
                var added = exposures.Where(set => read.Contains((set.Technique, gymOf[set.SessionId])))
                    .Select(set => set with { OtherGym = true }).ToList();
                if (added.Count > 0)
                    own[ordinal] = [.. (own.GetValueOrDefault(ordinal) ?? []).Concat(added).OrderByDescending(set => set.CompletedAt)];
            }
        }
    }

    /// A start taken from another gym says so, ahead of what it did with that history, and lands on a
    /// weight this gym lists: a load held from there may not exist here. A step alone lists nothing.
    private static SetProgressionSuggestion StartedElsewhere(SetProgressionSuggestion suggestion, IReadOnlyList<SetExposure> exposures,
        string loadModel, string resistanceMode, string exerciseName, IReadOnlyList<double>? availableLoads)
        => suggestion.SourceSessionId is { } source && exposures.Any(set => set.OtherGym && set.SessionId == source)
            ? suggestion with
            {
                FromOtherGym = true,
                SuggestedLoadKg = loadModel == LoadModels.External && availableLoads is { Count: > 1 } && suggestion.SuggestedLoadKg is { } load
                    ? OnGymGrid(load, resistanceMode, new LoadOptions(0, AvailableLoadsKg: availableLoads),
                        ResistanceVariant.LoadIsHelp(loadModel, resistanceMode, exerciseName))
                    : suggestion.SuggestedLoadKg,
                Reason = "Nothing to go by at this gym yet: this starts from another gym's sets, so adjust to how it feels here. " + suggestion.Reason
            }
            : suggestion;
}
