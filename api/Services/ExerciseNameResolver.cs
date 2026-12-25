using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// Places written exercise names in this account's library, read once for a whole program. A name is linked by itself
/// only when it is a spelling of the exercise, or when the account linked it that way before; anything less certain is
/// left for the agent to settle, with the closest exercises to choose from.
internal sealed class ExerciseNameResolver
{
    private static readonly Regex StatesBuild = new(@"\b(?:plate|stack|selectori[sz]ed)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private readonly IReadOnlyDictionary<string, Guid> remembered;
    private readonly Dictionary<Guid, CatalogExercise> listed;
    private readonly IReadOnlyDictionary<Guid, SeedMetadata> seeded;
    private readonly GymProfileView? gym;
    private readonly HashSet<string> missingEquipment;
    private readonly Lazy<ExerciseNameCandidates> candidates;

    public Dictionary<string, Guid> Library { get; }
    public string? GymName => gym?.Name;
    public IReadOnlyCollection<CatalogExercise> Listed => listed.Values;

    private ExerciseNameResolver(Dictionary<string, Guid> library, IReadOnlyDictionary<string, Guid> remembered,
        List<CatalogExercise> exercises, IReadOnlyDictionary<Guid, SeedMetadata> seeded, GymProfileView? gym)
    {
        Library = library;
        this.remembered = remembered;
        this.seeded = seeded;
        this.gym = gym;
        listed = exercises.ToDictionary(exercise => exercise.Id);
        missingEquipment = (gym?.MissingEquipment ?? []).ToHashSet(StringComparer.Ordinal);
        candidates = new(() => new ExerciseNameCandidates(exercises, AtActiveGym));
    }

    public static async Task<ExerciseNameResolver> Load(AppDb db, CatalogService catalog, CancellationToken ct)
    {
        var activeGym = await GymProfiles.ActiveId(db, ct) is { } id
            ? await db.GymProfiles.AsNoTracking().SingleOrDefaultAsync(profile => profile.Id == id, ct) : null;
        return new ExerciseNameResolver(await catalog.MatchIndexForActiveGym(ct), await RememberedExerciseNames.Apply(db, ct),
            await catalog.All(ct), await CatalogMetadata.Read(db, ct), activeGym is null ? null : GymProfiles.ToView(activeGym, true));
    }

    public ExerciseNameMatch Match(string name)
    {
        if (remembered.TryGetValue(CatalogService.Normalize(name), out var chosen))
            return new(name, ExerciseMatchStatus.Linked, chosen, NameOf(chosen), "This account linked the name this way before.", []);
        if (CatalogMatching.FindWithDropped(Library, name) is { } link)
        {
            if (link.Dropped is { } dropped)
                return new(name, ExerciseMatchStatus.Check, null, null,
                    $"The closest exercise is {NameOf(link.Id)}, which leaves out \"{dropped}\".", candidates.Value.For(name, link.Id));
            var id = PausePrescription.Requested(name, null) && PausePrescription.Variant(Library, name) is { } paused ? paused : link.Id;
            return new(name, ExerciseMatchStatus.Linked, id, NameOf(id), OtherBuild(name, id) is { } other
                ? $"The name does not say which machine it means. The library also has {other}." : null, []);
        }
        if (CatalogMatching.IsAmbiguous(Library, name))
            return new(name, ExerciseMatchStatus.Ambiguous, null, null, "More than one exercise answers to this name.", candidates.Value.For(name));
        return new(name, ExerciseMatchStatus.None, null, null, CatalogMatching.LeavesChoice(name)
            ? "The program leaves this exercise to the lifter. Ask the user which one they want."
            : "No library exercise has this name.", candidates.Value.For(name));
    }

    /// The other build of the linked machine, when the written name names neither and the gym in use could host both.
    public string? OtherBuild(string name, Guid id)
    {
        if (remembered.ContainsKey(CatalogService.Normalize(name)) || StatesBuild.IsMatch(name) || !listed.TryGetValue(id, out var exercise)) return null;
        var slug = exercise.Slug.StartsWith(CatalogGymAliases.StackPrefix, StringComparison.Ordinal)
            ? exercise.Slug[CatalogGymAliases.StackPrefix.Length..] : CatalogGymAliases.StackPrefix + exercise.Slug;
        return listed.Values.FirstOrDefault(other => other.Slug == slug) is { } twin && AtActiveGym(id) && AtActiveGym(twin.Id) ? twin.Name : null;
    }

    public bool IsRemembered(string name) => remembered.ContainsKey(CatalogService.Normalize(name));

    /// Whether a program may use the exercise: in the picker, or an older identity that saved plans still use.
    public bool IsActive(Guid id) => listed.ContainsKey(id) || seeded.TryGetValue(id, out var seed) && seed.Active;

    public string NameOf(Guid id) => listed.TryGetValue(id, out var exercise) ? exercise.Name
        : seeded.TryGetValue(id, out var seed) ? seed.Name : "";

    public bool IsTimed(Guid? id) => id is { } known && (listed.TryGetValue(known, out var exercise) ? exercise.TrackingMode
        : seeded.TryGetValue(known, out var seed) ? seed.TrackingMode : TrackingModes.Reps) == TrackingModes.Duration;

    /// An account with no gym profile, or an identity the picker no longer lists, raises no warning.
    public bool AtActiveGym(Guid id) => gym is null || !listed.TryGetValue(id, out var exercise)
        || GymAvailability.Hosts(missingEquipment, gym.ExerciseOverrides, id, exercise.Requires);
}
