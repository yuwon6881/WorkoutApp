namespace Workout.Api.Services;

/// Finds library exercises the way people name them: every word counts, in any order and in any spelling the matcher
/// knows ("DB" is a dumbbell). When nothing carries all of the words, the closest names are offered and marked as such.
internal static class ExerciseCatalogSearch
{
    public sealed record Result(List<CatalogExercise> Exercises, bool Closest);

    /// The exercises that train a muscle the app shows, those it is trained by directly first. The stored label may be a
    /// group such as "Posterior chain", so the muscle is read the way the balance chart reads it.
    public static List<CatalogExercise> Training(IEnumerable<CatalogExercise> exercises, string muscle)
        => [.. exercises.Select(exercise => (Exercise: exercise, Rank: MuscleRank(exercise, muscle)))
            .Where(item => item.Rank is not null).OrderBy(item => item.Rank)
            .ThenBy(item => item.Exercise.Name, StringComparer.OrdinalIgnoreCase).Select(item => item.Exercise)];

    private static int? MuscleRank(CatalogExercise exercise, string muscle)
    {
        bool Is(string? value) => muscle.Equals(value, StringComparison.OrdinalIgnoreCase);
        if (Is(exercise.Muscle) || MuscleAttribution.PrimaryFor(exercise.Name, exercise.Muscle).Any(credit => Is(credit.Region))) return 0;
        return MuscleAttribution.For(exercise.Name, exercise.Muscle, exercise.SecondaryMuscles).Any(credit => Is(credit.Region)) ? 1 : null;
    }

    public static Result Find(IReadOnlyList<CatalogExercise> exercises, string query)
    {
        var written = CatalogService.Normalize(query);
        var words = CatalogMatching.Words(written);
        var hits = exercises.Select(exercise => (Exercise: exercise, Score: Score(exercise, written, words)))
            .Where(item => item.Score is not null).OrderBy(item => item.Score)
            .ThenBy(item => item.Exercise.Name.Length).ThenBy(item => item.Exercise.Name, StringComparer.OrdinalIgnoreCase)
            .Select(item => item.Exercise).ToList();
        if (hits.Count > 0 || words.Count == 0) return new(hits, false);
        var byId = exercises.ToDictionary(exercise => exercise.Id);
        return new([.. new ExerciseNameCandidates(exercises, _ => true).For(query).Select(candidate => byId[candidate.ExerciseId])], true);
    }

    /// Lower is closer; null is no match. The name itself, then a name holding the phrase, then one holding every word.
    private static int? Score(CatalogExercise exercise, string written, List<string> words)
    {
        var name = CatalogService.Normalize(exercise.Name);
        var aliases = exercise.Aliases.Select(CatalogService.Normalize).ToList();
        if (name == written) return 0;
        if (aliases.Contains(written) || CatalogService.Normalize(exercise.Slug) == written) return 1;
        if (written.Length > 0 && name.Contains(written)) return name.StartsWith(written, StringComparison.Ordinal) ? 2 : 3;
        if (written.Length > 0 && aliases.Any(alias => alias.Contains(written))) return 4;
        if (words.Count == 0) return null;
        var inName = CatalogMatching.Words(name);
        var inAliases = aliases.SelectMany(CatalogMatching.Words).ToHashSet(StringComparer.Ordinal);
        var about = CatalogMatching.Words(CatalogService.Normalize($"{exercise.Equipment} {exercise.Muscle}"));
        var score = 5;
        foreach (var word in words)
        {
            if (Holds(inName, word)) continue;
            if (Holds(inAliases, word)) score += 1;
            else if (Holds(about, word)) score += 2;
            else return null;
        }
        return score;
    }

    /// A short word must be the whole word, so "ab" does not start matching everything that merely begins with it.
    private static bool Holds(IEnumerable<string> words, string word)
        => words.Any(candidate => candidate == word || word.Length >= 3 && candidate.StartsWith(word, StringComparison.Ordinal));
}
