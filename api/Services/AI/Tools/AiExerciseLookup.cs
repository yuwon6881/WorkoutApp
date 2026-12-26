using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services.AI.Tools;

/// Finds the exercise a tool was asked about, by id, slug or written name. Names go through the matcher that links an
/// uploaded program, so "Incline Dumbbell Press" means the same exercise to the assistant as it does everywhere else.
internal sealed class AiExerciseLookup
{
    public sealed record Known(Guid Id, string Slug, string Name, string Muscle, string WeightBasis, string LoadModel = LoadModels.External);
    public sealed record Closest(string ExerciseId, string Name, string Muscle, string Equipment);
    public sealed record Answer(Known? Exercise, string Reason, List<Closest> Closest);

    private readonly AppDb db;
    private readonly ExerciseNameResolver resolver;

    private AiExerciseLookup(AppDb db, ExerciseNameResolver resolver) => (this.db, this.resolver) = (db, resolver);

    public static async Task<AiExerciseLookup> Load(AppDb db, CancellationToken ct)
        => new(db, await ExerciseNameResolver.Load(db, new CatalogService(db), ct));

    public async Task<Answer> Find(string written, CancellationToken ct)
    {
        // A tool result's own name, slug or id is taken at its word before any spelling is considered.
        var exact = resolver.Listed.FirstOrDefault(exercise => Names(exercise.Id, exercise.Slug, written))
            ?? resolver.Listed.FirstOrDefault(exercise => exercise.Name.Equals(written, StringComparison.OrdinalIgnoreCase));
        if (exact is not null) return new(Of(exact), "", []);
        if (await Retired(written, ct) is { } retired) return new(retired, "", []);
        var match = resolver.Match(written);
        if (match.ExerciseId is { } id)
        {
            if (resolver.Listed.FirstOrDefault(exercise => exercise.Id == id) is { } listed) return new(Of(listed), "", []);
            if (await Retired(id.ToString(), ct) is { } linked) return new(linked, "", []);
        }
        return new(null, match.Reason ?? "No library exercise has this name.",
            [.. match.Candidates.Select(candidate => new Closest(candidate.ExerciseId.ToString(), candidate.Name, candidate.Muscle, candidate.Equipment))]);
    }

    private static Known Of(CatalogExercise exercise) => new(exercise.Id, exercise.Slug, exercise.Name, exercise.Muscle, exercise.WeightBasis, exercise.LoadModel);

    private static bool Names(Guid id, string slug, string written)
        => slug.Equals(written, StringComparison.OrdinalIgnoreCase) || Guid.TryParse(written, out var parsed) && parsed == id;

    /// An identity the picker no longer lists can still own saved workouts.
    private async Task<Known?> Retired(string written, CancellationToken ct)
    {
        var id = Guid.TryParse(written, out var parsed) ? parsed : Guid.Empty;
        var lowered = written.ToLowerInvariant();
        return await db.Exercises.AsNoTracking()
            .Where(exercise => exercise.Id == id || exercise.Slug == lowered || exercise.Name.ToLower() == lowered)
            .Select(exercise => new Known(exercise.Id, exercise.Slug, exercise.Name, exercise.Muscle, exercise.WeightBasis, exercise.LoadModel))
            .FirstOrDefaultAsync(ct);
    }
}
