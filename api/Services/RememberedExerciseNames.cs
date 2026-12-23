using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;

namespace Workout.Api.Services;

/// Remembers how this account links a written exercise name, so the next program that writes it
/// is linked the same way.
///
/// Progression follows the library exercise, so a program that writes "High-Bar Squat" for the
/// lifter's usual "Squat" would otherwise start a second history from nothing. Rather than merge
/// histories after the fact, the written name is resolved to the exercise the lifter already chose
/// for it. A choice is learned only from a link the lifter confirmed to their agent, it
/// is applied as an exact-name match ahead of the library's own spellings, and linking the name
/// back to the library's pick forgets it. Nothing here changes a logged workout or a progression row.
internal static class RememberedExerciseNames
{
    /// Active choices are looked up separately from the library's fallback matching. Archived
    /// exercises are skipped, so their names fall back to the library's own match.
    public static async Task<IReadOnlyDictionary<string, Guid>> Apply(AppDb db, CancellationToken ct)
    {
        var choices = await db.ExerciseNameChoices.AsNoTracking()
            .Select(choice => new { choice.NameKey, choice.ExerciseId }).ToListAsync(ct);
        if (choices.Count == 0) return new Dictionary<string, Guid>();
        var shared = await CatalogMetadata.Read(db, ct);
        var ids = choices.Select(choice => choice.ExerciseId).Distinct().ToList();
        var customs = await db.CustomExercises.AsNoTracking()
            .Where(exercise => ids.Contains(exercise.Id) && !exercise.Archived)
            .Select(exercise => exercise.Id).ToListAsync(ct);
        var available = customs.ToHashSet();
        return choices.Where(choice => available.Contains(choice.ExerciseId) ||
                shared.TryGetValue(choice.ExerciseId, out var exercise) && exercise.Active)
            .ToDictionary(choice => choice.NameKey, choice => choice.ExerciseId, StringComparer.Ordinal);
    }

    /// Whether the link says something the library would not say by itself.
    public static bool Differs(Dictionary<string, Guid> library, string name, Guid exerciseId) => CatalogMatching.FindWithDropped(library, name)?.Id != exerciseId;

    /// Stores what each written name (normalised) now means. Linking a name to the library's own pick forgets it.
    public static async Task Remember(AppDb db, IReadOnlyDictionary<string, Guid> learned, Dictionary<string, Guid> library, CancellationToken ct)
    {
        if (learned.Count == 0) return;
        var keys = learned.Keys.ToList();
        var existing = await db.ExerciseNameChoices.Where(choice => keys.Contains(choice.NameKey)).ToListAsync(ct);
        var byKey = existing.ToDictionary(choice => choice.NameKey, StringComparer.Ordinal);
        foreach (var (key, exerciseId) in learned)
        {
            byKey.TryGetValue(key, out var choice);
            if (!Differs(library, key, exerciseId))
            {
                if (choice is not null) db.ExerciseNameChoices.Remove(choice);
                continue;
            }
            if (choice is null)
            {
                db.ExerciseNameChoices.Add(new ExerciseNameChoice { UserId = db.CurrentUser!.Value, NameKey = key, ExerciseId = exerciseId });
                continue;
            }
            if (choice.ExerciseId == exerciseId) continue;
            choice.ExerciseId = exerciseId;
            choice.UpdatedAt = DateTime.UtcNow;
            choice.Revision++;
        }
    }
}
