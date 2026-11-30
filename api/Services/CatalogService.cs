using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public record CatalogExercise(Guid Id, string Slug, string Name, string Muscle, string Equipment, List<string> Aliases, double LoadStepKg,
    string LoadModel = LoadModels.External, string MovementPattern = "", string Source = "catalog", bool IsCustom = false, bool Archived = false,
    List<string>? SecondaryMuscles = null, string Category = ExerciseCategories.FreeWeights,
    List<double>? AvailableLoadsKg = null, string TrackingMode = TrackingModes.Reps,
    string LoadSource = LoadSources.App, string? LoadEquipmentGroup = null,
    string WeightBasis = WeightBases.Total, List<string>? Requires = null);

public record SubstitutionCandidate(Guid ExerciseId, string Name, string Muscle, string Equipment,
    string Source, int Rank, bool IsCatalog, string MovementPattern = "", List<string>? SecondaryMuscles = null);

public sealed class CatalogService(AppDb db)
{
    // Catalog rows are shared across accounts. Keep this process-local and bounded;
    // custom exercises are still loaded through the account-scoped query below.
    // The short expiry also makes a catalog seed visible without requiring a
    // restart or a cross-service cache invalidation channel.
    private static readonly MemoryCache SharedCache = new(new MemoryCacheOptions { SizeLimit = 4 });
    private static string SharedCacheKey(AppDb db)
    {
        var connection = db.Database.GetDbConnection();
        return $"workout:catalog:active:v3:{connection.DataSource}:{connection.Database}";
    }

    /// Movements a document writes as one word, two words, or hyphenated interchangeably. The
    /// catalog is itself inconsistent — "Neutral-Grip Pullup" sits beside "Close-Grip Pull-Up" —
    /// so both the library and the written name settle on the joined spelling here rather than
    /// needing an alias for every grip and prefix a document might put in front.
    private static readonly Regex CompoundMovement =
        new(@"\b(pull|push|chin|sit|step|hang|warm) (ups?|downs?)\b", RegexOptions.Compiled);

    /// Normalizing on comparison keeps "Barbell Bench-Press" and "barbell bench press" the same key.
    public static string Normalize(string value)
    {
        // An apostrophe joins its word rather than splitting it: "Farmer's Walk" is "Farmers Walks" said once.
        var joined = value.Trim().ToLowerInvariant().Replace("'", "").Replace("’", "");
        var cleaned = new string(joined.Select(c => char.IsAsciiLetterOrDigit(c) ? c : ' ').ToArray());
        var words = string.Join(' ', cleaned.Split(' ', StringSplitOptions.RemoveEmptyEntries));
        return CompoundMovement.Replace(words, "$1$2");
    }

    public static List<string> NormalizeMuscles(string? primary, IEnumerable<string>? secondary)
    {
        var primaryKey = Normalize(primary ?? "");
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var output = new List<string>();
        foreach (var value in secondary ?? [])
        {
            var clean = string.Join(' ', (value ?? "").Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries));
            var key = Normalize(clean);
            if (key.Length == 0 || key == primaryKey || !seen.Add(key)) continue;
            output.Add(clean);
        }
        return output;
    }

    private static List<string> ReadMuscles(string? json, string primary)
    {
        try { return NormalizeMuscles(primary, string.IsNullOrWhiteSpace(json) ? [] : Json.Read<List<string>>(json)); }
        catch { return []; }
    }

    private static List<string> ReadRequires(string? json)
    {
        try { return string.IsNullOrWhiteSpace(json) ? [] : Json.Read<List<string>>(json); }
        catch { return []; }
    }

    public static bool IsPlaceholder(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return true;
        var norm = Normalize(text);
        return norm is "n a" or "na" or "none" or "see notes" or "see note" or "view notes" or "view note" or "null";
    }

    public async Task<List<CatalogExercise>> All(CancellationToken ct)
    {
        var shared = await Shared(ct);
        var output = shared.Select(x => x with { Aliases = x.Aliases.ToList() }).ToList();
        var custom = await db.CustomExercises.AsNoTracking().Where(x => !x.Archived).OrderBy(x => x.Name).ToListAsync(ct);
        output.AddRange(custom.Select(x => new CatalogExercise(x.Id, $"custom-{x.Id:N}", x.Name, x.Muscle, x.Equipment, [], x.LoadStepKg,
            LoadModels.All.Contains(x.LoadModel) ? x.LoadModel : LoadModels.External, x.MovementPattern, "custom", true, false,
            ReadMuscles(x.SecondaryMusclesJson, x.Muscle), ExerciseCategories.Normalize(x.Category, x.Equipment, x.LoadModel),
            null, TrackingModes.Normalize(x.TrackingMode), WeightBasis: x.WeightBasis,
            Requires: [.. GymEquipment.ForEquipment(x.Equipment)])));
        var rules = await LoadRuleReader.Read(db, null, ct);
        var customUnits = custom.ToDictionary(x => x.Id, x => x.LoadStepUnit);
        return output.Select(exercise =>
        {
            var resolved = rules.Resolve(exercise.Id, exercise.LoadStepKg, exercise.Equipment, exercise.LoadModel,
                customUnits.GetValueOrDefault(exercise.Id, WeightUnits.Kg));
            return exercise with
            {
                LoadStepKg = resolved.StepKg,
                AvailableLoadsKg = resolved.AvailableLoadsKg?.ToList(),
                LoadSource = resolved.Source,
                LoadEquipmentGroup = resolved.EquipmentGroup
            };
        }).ToList();
    }

    private async Task<List<CatalogExercise>> Shared(CancellationToken ct)
    {
        // Test and local SQLite databases are deliberately isolated per harness;
        // never let a process-global production cache leak rows between them.
        var sqlite = db.Database.IsSqlite();
        var key = sqlite ? "" : SharedCacheKey(db);
        if (!sqlite && SharedCache.TryGetValue<List<CatalogExercise>>(key, out var cached) && cached is not null)
            return cached;

        var exercises = await db.Exercises.AsNoTracking().Where(x => x.Active)
            .OrderBy(x => x.Name)
            .Select(x => new { x.Id, x.Slug, x.Name, x.Muscle, x.Equipment, x.Category, x.LoadStepKg, x.LoadModel, x.MovementPattern, x.SecondaryMusclesJson, x.TrackingMode, x.WeightBasis, x.RequiresJson })
            .ToListAsync(ct);
        var ids = exercises.Select(x => x.Id).ToList();
        var aliases = ids.Count == 0 ? [] : await db.Aliases.AsNoTracking().Where(a => ids.Contains(a.ExerciseId)).ToListAsync(ct);
        var aliasesByExercise = aliases.GroupBy(a => a.ExerciseId)
            .ToDictionary(g => g.Key, g => g.Select(a => a.Alias).OrderBy(a => a).ToList());
        var result = CatalogSynonyms.Listings(exercises.Select(x => new CatalogExercise(x.Id, x.Slug, x.Name, x.Muscle, x.Equipment,
            aliasesByExercise.GetValueOrDefault(x.Id) ?? [], x.LoadStepKg,
            LoadModels.All.Contains(x.LoadModel) ? x.LoadModel : LoadModels.External, x.MovementPattern, "catalog", false, false,
            ReadMuscles(x.SecondaryMusclesJson, x.Muscle), ExerciseCategories.Normalize(x.Category, x.Equipment, x.LoadModel),
            null, TrackingModes.Normalize(x.TrackingMode), WeightBasis: x.WeightBasis,
            Requires: ReadRequires(x.RequiresJson))).ToList());
        if (!sqlite && db.Database.CurrentTransaction is null)
            SharedCache.Set(key, result, new MemoryCacheEntryOptions
            {
                Size = 1,
                AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(10)
            });
        return result;
    }

    /// Returns candidates in the server-defined order: imported alternatives first, then curated
    /// movement matches, followed by the searchable catalog. An unresolved imported name remains
    /// a valid candidate with a null id and is never silently mapped to a neighbour.
    public async Task<List<SubstitutionCandidate>> Substitutions(Guid? exerciseId, string? name,
        IEnumerable<string>? importedAlternatives, string? query, CancellationToken ct)
    {
        var all = await All(ct);
        var current = exerciseId is { } id ? all.FirstOrDefault(x => x.Id == id) :
            all.FirstOrDefault(x => Normalize(x.Name) == Normalize(name ?? ""));
        var search = Normalize(query ?? "");
        var output = new List<SubstitutionCandidate>();
        var seenNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var rank = 0;
        foreach (var imported in importedAlternatives ?? [])
        {
            var clean = imported?.Trim() ?? "";
            if (clean.Length == 0 || IsPlaceholder(clean) || !seenNames.Add(Normalize(clean))) continue;
            var match = all.FirstOrDefault(x => Normalize(x.Name) == Normalize(clean) || x.Aliases.Any(a => Normalize(a) == Normalize(clean)));
            if (match == null) continue;
            output.Add(new SubstitutionCandidate(match.Id, match.Name, match.Muscle, match.Equipment,
                "imported", rank++, true, match.MovementPattern, match.SecondaryMuscles));
        }
        IEnumerable<CatalogExercise> filtered = all;
        if (search.Length > 0)
            filtered = filtered.Where(x => Normalize(x.Name).Contains(search) || Normalize(x.Muscle).Contains(search) ||
                Normalize(x.Equipment).Contains(search) || (x.SecondaryMuscles ?? []).Any(muscle => Normalize(muscle).Contains(search)) ||
                x.Aliases.Any(a => Normalize(a).Contains(search)));
        var similar = current is null ? filtered : filtered.Where(x => x.Id != current.Id &&
            (!string.IsNullOrWhiteSpace(current.MovementPattern) && string.Equals(x.MovementPattern, current.MovementPattern, StringComparison.OrdinalIgnoreCase) ||
             string.Equals(x.Muscle, current.Muscle, StringComparison.OrdinalIgnoreCase) ||
             string.Equals(x.Equipment, current.Equipment, StringComparison.OrdinalIgnoreCase) ||
             SharedSecondary(current, x) > 0));
        foreach (var candidate in similar.OrderBy(x => SimilarityScore(current, x)).ThenBy(x => x.Name))
        {
            if (!seenNames.Add(Normalize(candidate.Name))) continue;
            output.Add(new SubstitutionCandidate(candidate.Id, candidate.Name, candidate.Muscle, candidate.Equipment,
                "similar", rank++, true, candidate.MovementPattern, candidate.SecondaryMuscles));
        }
        foreach (var candidate in filtered.OrderBy(x => x.Name))
        {
            if (current?.Id == candidate.Id) continue;
            if (!seenNames.Add(Normalize(candidate.Name))) continue;
            output.Add(new SubstitutionCandidate(candidate.Id, candidate.Name, candidate.Muscle, candidate.Equipment,
                "library", rank++, true, candidate.MovementPattern, candidate.SecondaryMuscles));
        }
        return output;
    }

    private static int SimilarityScore(CatalogExercise? source, CatalogExercise candidate)
    {
        if (source is null) return 0;
        var sourceSecondary = source.SecondaryMuscles ?? [];
        var candidateSecondary = candidate.SecondaryMuscles ?? [];
        var sharedSecondary = sourceSecondary.Count(value => candidateSecondary.Any(candidateValue =>
            string.Equals(value, candidateValue, StringComparison.OrdinalIgnoreCase)));
        var samePrimary = string.Equals(source.Muscle, candidate.Muscle, StringComparison.OrdinalIgnoreCase);
        if (samePrimary && sharedSecondary > 0) return -100 - sharedSecondary;
        if (samePrimary) return -80;
        if (sharedSecondary > 0) return -60 - sharedSecondary;
        if (!string.IsNullOrWhiteSpace(source.MovementPattern) && string.Equals(source.MovementPattern, candidate.MovementPattern, StringComparison.OrdinalIgnoreCase)) return -40;
        if (string.Equals(source.Equipment, candidate.Equipment, StringComparison.OrdinalIgnoreCase)) return -20;
        return 0;
    }

    private static int SharedSecondary(CatalogExercise source, CatalogExercise candidate)
        => (source.SecondaryMuscles ?? []).Count(value => (candidate.SecondaryMuscles ?? []).Any(candidateValue =>
            string.Equals(value, candidateValue, StringComparison.OrdinalIgnoreCase)));

    /// Returns the catalog id for a written name, or null when nothing matches.
    /// An unmatched name stays unresolved; it is never guessed into a neighbouring exercise.
    /// Every name the library answers to, against the exercise it names. A caller with many names
    /// to place — an import draft is a hundred of them — builds this once and asks it directly,
    /// rather than reading the whole catalog again for each name. It is never held between calls:
    /// A reviewer can choose an exercise explicitly when an import name was not matched.
    public async Task<Dictionary<string, Guid>> MatchIndex(CancellationToken ct)
    {
        var built = new Dictionary<string, Guid>(StringComparer.Ordinal);
        // Later entries never displace earlier ones, so a curated alias keeps its exercise when a
        // custom name happens to normalise to the same words.
        var shared = await Shared(ct);
        foreach (var exercise in shared)
        {
            foreach (var alias in exercise.Aliases) built.TryAdd(Normalize(alias), exercise.Id);
            built.TryAdd(Normalize(exercise.Name), exercise.Id);
        }
        var customs = await db.CustomExercises.AsNoTracking().Where(x => !x.Archived).ToListAsync(ct);
        foreach (var custom in customs) built.TryAdd(Normalize(custom.Name), custom.Id);
        // Then the same names as a table may spell them: a library entry stored as "DB Preacher
        // Curl" is what a document means by "Dumbbell Preacher Curl". These come after every
        // literal key, so an exact name always keeps the exercise it names.
        // A derived spelling claimed by two different exercises is ambiguous: it is left out so the
        // name stays unresolved for review instead of following whichever entry the catalog lists first.
        var derived = new Dictionary<string, Guid?>(StringComparer.Ordinal);
        void Derive(Guid id, IEnumerable<string> keys)
        {
            foreach (var key in keys)
                derived[key] = derived.TryGetValue(key, out var seen) && seen != id ? null : id;
        }
        foreach (var exercise in shared)
            Derive(exercise.Id, exercise.Aliases.Append(exercise.Name).SelectMany(name => CatalogMatching.LibraryKeys(Normalize(name))));
        foreach (var custom in customs) Derive(custom.Id, CatalogMatching.LibraryKeys(Normalize(custom.Name)));
        // Ambiguity is stored, not dropped, so a lookup stops there rather than falling through to a shorter name.
        foreach (var (key, id) in derived)
            built.TryAdd(key, id ?? CatalogMatching.Ambiguous);
        return built;
    }

    /// The same index, with a plain machine name ("Leg Curl") settled on the build the active gym
    /// can host. Used where a document's names become an exercise list for this lifter.
    public async Task<Dictionary<string, Guid>> MatchIndexForActiveGym(CancellationToken ct)
    {
        var index = await MatchIndex(ct);
        if (await GymProfiles.ActiveId(db, ct) is not { } activeId) return index;
        var gym = await db.GymProfiles.AsNoTracking().SingleOrDefaultAsync(x => x.Id == activeId, ct);
        return gym is null ? index : CatalogGymAliases.Apply(index, await Shared(ct), GymProfiles.ToView(gym, true));
    }

    public async Task<Guid?> Match(string name, CancellationToken ct)
        => CatalogMatching.Find(await MatchIndex(ct), name);


    public async Task RequireActive(Guid? id, CancellationToken ct)
    {
        if (id == null) return;
        var shared = await CatalogMetadata.Read(db, ct);
        if (shared.TryGetValue(id.Value, out var seed))
        {
            Validation.Require(seed.Active, "That exercise is not in the library.", 400);
            return;
        }
        var custom = await db.CustomExercises.AsNoTracking().AnyAsync(x => x.Id == id && !x.Archived, ct);
        Validation.Require(custom, "That exercise is not in the library.", 400);
    }

    /// The set form of RequireActive: a workout, template, or program is checked against cached
    /// seed metadata first, touching custom rows only when unknown IDs remain.
    public async Task RequireAllActive(IEnumerable<Guid?> ids, CancellationToken ct)
    {
        var wanted = ids.Where(id => id != null).Select(id => id!.Value).Distinct().ToList();
        if (wanted.Count == 0) return;
        var shared = await CatalogMetadata.Read(db, ct);
        var missing = new List<Guid>();
        foreach (var id in wanted)
        {
            if (shared.TryGetValue(id, out var seed))
                Validation.Require(seed.Active, "That exercise is not in the library.", 400);
            else
                missing.Add(id);
        }
        if (missing.Count == 0) return;
        var found = await db.CustomExercises.AsNoTracking().Where(x => missing.Contains(x.Id) && !x.Archived).Select(x => x.Id).ToListAsync(ct);
        Validation.Require(found.Count == missing.Count, "That exercise is not in the library.", 400);
    }

    public async Task<Dictionary<Guid, string>> LoadModelsFor(IEnumerable<Guid?> ids, CancellationToken ct)
    {
        var wanted = ids.Where(id => id != null).Select(id => id!.Value).Distinct().ToList();
        if (wanted.Count == 0) return [];
        var shared = await CatalogMetadata.Read(db, ct);
        var output = new Dictionary<Guid, string>();
        var missing = new List<Guid>();
        foreach (var id in wanted)
        {
            if (shared.TryGetValue(id, out var seed))
                output[id] = LoadModels.All.Contains(seed.LoadModel) ? seed.LoadModel : LoadModels.External;
            else
                missing.Add(id);
        }
        if (missing.Count == 0) return output;
        // Archived custom exercises stay readable for historical/template references. They are
        // excluded from the picker and RequireActive, but their original load model is needed
        // when an existing prescription is opened.
        var custom = await db.CustomExercises.AsNoTracking().Where(x => missing.Contains(x.Id))
            .Select(x => new { x.Id, x.LoadModel }).ToListAsync(ct);
        foreach (var row in custom) output[row.Id] = LoadModels.All.Contains(row.LoadModel) ? row.LoadModel : LoadModels.External;
        return output;
    }

    /// Only timed exercises are returned; anything absent is measured in reps. Archived custom
    /// exercises stay included so an older workout still shows its timed sets as time.
    public Task<Dictionary<Guid, string>> TrackingModesFor(IEnumerable<Guid?> ids, CancellationToken ct)
        => TrackingModesFor(db, ids, ct);

    public static async Task<Dictionary<Guid, string>> TrackingModesFor(AppDb db, IEnumerable<Guid?> ids, CancellationToken ct)
    {
        var wanted = ids.Where(id => id != null).Select(id => id!.Value).Distinct().ToList();
        if (wanted.Count == 0) return [];
        var shared = await CatalogMetadata.Read(db, ct);
        var output = new Dictionary<Guid, string>();
        var missing = new List<Guid>();
        foreach (var id in wanted)
        {
            if (shared.TryGetValue(id, out var seed))
            {
                if (seed.TrackingMode == TrackingModes.Duration) output[id] = TrackingModes.Duration;
            }
            else
                missing.Add(id);
        }
        if (missing.Count == 0) return output;
        var custom = await db.CustomExercises.AsNoTracking()
            .Where(x => missing.Contains(x.Id) && x.TrackingMode == TrackingModes.Duration)
            .Select(x => x.Id).ToListAsync(ct);
        foreach (var id in custom) output[id] = TrackingModes.Duration;
        return output;
    }

    public async Task<string> NameFor(Guid id, CancellationToken ct)
    {
        var shared = await CatalogMetadata.Read(db, ct);
        var name = shared.TryGetValue(id, out var seed) && seed.Active ? seed.Name : null;
        if (name != null) return name;
        name = await db.CustomExercises.AsNoTracking().Where(x => x.Id == id).Select(x => x.Name).SingleOrDefaultAsync(ct);
        Validation.Require(name != null, "That exercise is not in the library.", 400);
        return name!;
    }

    public async Task<Dictionary<Guid, string>> MusclesFor(IEnumerable<Guid> ids, CancellationToken ct)
    {
        var wanted = ids.Distinct().ToList();
        if (wanted.Count == 0) return [];
        var shared = await CatalogMetadata.Read(db, ct);
        var output = new Dictionary<Guid, string>();
        var missing = new List<Guid>();
        foreach (var id in wanted)
        {
            if (shared.TryGetValue(id, out var seed)) output[id] = seed.Muscle;
            else missing.Add(id);
        }
        if (missing.Count == 0) return output;
        var custom = await db.CustomExercises.AsNoTracking().Where(x => missing.Contains(x.Id))
            .Select(x => new { x.Id, x.Muscle }).ToListAsync(ct);
        foreach (var row in custom) output[row.Id] = row.Muscle;
        return output;
    }

    public async Task<Dictionary<Guid, (string Primary, List<string> Secondary)>> MuscleProfilesFor(
        IEnumerable<Guid> ids, CancellationToken ct)
    {
        var wanted = ids.Distinct().ToList();
        if (wanted.Count == 0) return [];

        var shared = await CatalogMetadata.Read(db, ct);
        var output = new Dictionary<Guid, (string Primary, List<string> Secondary)>();
        var missing = new List<Guid>();
        foreach (var id in wanted)
        {
            if (shared.TryGetValue(id, out var seed))
                output[id] = (seed.Muscle, ReadMuscles(seed.SecondaryMusclesJson, seed.Muscle));
            else
                missing.Add(id);
        }
        if (missing.Count == 0) return output;

        // Historical exercises remain resolvable after they are archived, so include all of the
        // current user's custom rows rather than only the active picker entries.
        var custom = await db.CustomExercises.AsNoTracking().Where(x => missing.Contains(x.Id))
            .Select(x => new { x.Id, x.Muscle, x.SecondaryMusclesJson }).ToListAsync(ct);
        foreach (var row in custom)
            output[row.Id] = (row.Muscle, ReadMuscles(row.SecondaryMusclesJson, row.Muscle));
        return output;
    }
}
