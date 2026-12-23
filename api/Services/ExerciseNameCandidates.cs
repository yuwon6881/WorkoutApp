namespace Workout.Api.Services;

/// The library exercises a written name could mean, closest first. Closeness is the share of words two names have in
/// common, each weighted by how few exercises use it: "incline" says more about a movement than "machine" does.
internal sealed class ExerciseNameCandidates
{
    /// Below this share the names have little more than one common word in common.
    private const double Closest = 0.2;

    private sealed record Entry(CatalogExercise Exercise, List<List<string>> Names);

    private readonly List<Entry> entries;
    private readonly Dictionary<string, double> weights;
    private readonly Func<Guid, bool> atActiveGym;

    public ExerciseNameCandidates(IReadOnlyList<CatalogExercise> exercises, Func<Guid, bool> atActiveGym)
    {
        this.atActiveGym = atActiveGym;
        entries = [.. exercises.Select(exercise => new Entry(exercise,
            [.. exercise.Aliases.Append(exercise.Name).Select(name => CatalogMatching.Words(CatalogService.Normalize(name))).Where(words => words.Count > 0)]))];
        weights = entries.SelectMany(entry => entry.Names.SelectMany(words => words).Distinct(StringComparer.Ordinal))
            .GroupBy(word => word, StringComparer.Ordinal)
            .ToDictionary(group => group.Key, group => Math.Log(1 + (double)entries.Count / group.Count()), StringComparer.Ordinal);
    }

    /// An exercise the matcher itself settled on comes first, whatever its words score.
    public List<ExerciseCandidate> For(string name, Guid? first = null)
    {
        var written = CatalogMatching.Words(CatalogService.Normalize(name)).ToHashSet(StringComparer.Ordinal);
        return [.. entries.Select(entry => (entry.Exercise, Score: entry.Exercise.Id == first ? double.MaxValue
                : entry.Names.Select(words => Similarity(written, words)).DefaultIfEmpty(0).Max(), Here: atActiveGym(entry.Exercise.Id)))
            .Where(item => item.Score >= Closest)
            .OrderByDescending(item => item.Score).ThenByDescending(item => item.Here).ThenBy(item => item.Exercise.Name, StringComparer.OrdinalIgnoreCase)
            .Take(ProgramDocumentLimits.MaxCandidates)
            .Select(item => new ExerciseCandidate(item.Exercise.Id, item.Exercise.Name, item.Exercise.Muscle, item.Exercise.Equipment, item.Exercise.IsCustom, item.Here))];
    }

    private double Similarity(HashSet<string> written, List<string> words)
    {
        var shared = words.Where(written.Contains).Sum(Weight);
        return shared == 0 ? 0 : shared / Math.Sqrt(written.Sum(Weight) * words.Sum(Weight));
    }

    /// A word no exercise uses still counts against the match, as the rarest word would.
    private double Weight(string word) => weights.TryGetValue(word, out var weight) ? weight : Math.Log(1 + entries.Count);
}
