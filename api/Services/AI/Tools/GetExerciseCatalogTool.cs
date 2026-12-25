using System.Text.Json.Nodes;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services.AI.Tools;

public sealed class GetExerciseCatalogTool : IAiTool
{
    private readonly AppDb _db;

    public GetExerciseCatalogTool(AppDb db)
    {
        _db = db;
    }

    public string Name => "get_exercise_catalog";
    public string Description => "Search the exercise catalog by keyword, muscle group, equipment, or category.";

    public JsonObject ParametersSchema => new()
    {
        ["type"] = "object",
        ["properties"] = new JsonObject
        {
            ["query"] = new JsonObject
            {
                ["type"] = "string",
                ["description"] = "Words from the exercise's name, in any order (e.g. 'squat', 'incline dumbbell press')."
            },
            ["muscle"] = new JsonObject
            {
                ["type"] = "string",
                ["description"] = $"Filter by the muscle trained: {string.Join(", ", MuscleRegions.All)}. Exercises that train it directly come first."
            },
            ["equipment"] = new JsonObject
            {
                ["type"] = "string",
                ["description"] = "Filter by equipment (e.g. 'Barbell', 'Dumbbell', 'Cable', 'Machine', 'Smith Machine', 'Bodyweight')."
            },
            ["category"] = new JsonObject
            {
                ["type"] = "string",
                ["description"] = "Filter by category: Free Weights, Machine, Body Weight, or Bands."
            },
            ["limit"] = new JsonObject
            {
                ["type"] = "integer",
                ["description"] = "Maximum results to return (1-25, default 10)."
            }
        }
    };

    public string ProgressLabel(AiToolArgs args) => "Searching exercise catalog...";

    public async Task<AiToolResult> ExecuteAsync(AiToolArgs args, AiToolContext context, CancellationToken cancellationToken)
    {
        var query = args.OptionalString("query", 100);
        var muscle = args.OptionalString("muscle", 60);
        var equipment = args.OptionalString("equipment", 60);
        var category = args.OptionalString("category", 60);
        var limit = args.OptionalInt("limit", 1, 25) ?? 10;

        // The app's canonical catalog, including account-owned exercises and normalized metadata.
        var catalog = await new CatalogService(_db).All(cancellationToken);
        var filtered = muscle is null ? catalog.OrderBy(e => e.Name, StringComparer.OrdinalIgnoreCase).ToList() : ExerciseCatalogSearch.Training(catalog, muscle);
        if (equipment is not null) filtered = [.. filtered.Where(e => e.Equipment.Equals(equipment, StringComparison.OrdinalIgnoreCase))];
        if (category is not null) filtered = [.. filtered.Where(e => e.Category.Equals(category, StringComparison.OrdinalIgnoreCase))];
        var found = query is null ? new ExerciseCatalogSearch.Result(filtered, false) : ExerciseCatalogSearch.Find(filtered, query);

        var results = found.Exercises.Take(limit)
            .Select(e => new
            {
                id = e.Id.ToString(),
                slug = e.Slug,
                name = e.Name,
                muscle = e.Muscle,
                equipment = e.Equipment,
                category = e.Category,
                loadModel = e.LoadModel,
                weightBasis = e.WeightBasis,
                trackingMode = e.TrackingMode,
                isCustom = e.IsCustom
            })
            .ToList();

        foreach (var r in results)
        {
            context.Evidence.Record(AiEvidenceLedger.Exercise, r.id);
            context.Evidence.Record(AiEvidenceLedger.Exercise, r.slug);
        }

        return AiToolResult.Of(new
        {
            count = results.Count,
            exercises = results,
            message = results.Count == 0 ? Nothing(catalog, muscle, equipment, category)
                : found.Closest ? "No exercise has all of these words. These are the closest names." : null
        }, truncated: found.Exercises.Count > limit, approximate: found.Closest);
    }

    /// A filter value the library does not use would otherwise read as "you have no such exercise".
    private static string Nothing(List<CatalogExercise> catalog, string? muscle, string? equipment, string? category)
    {
        static string? Unknown(string filter, string? value, IEnumerable<string> known)
        {
            var values = known.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            return value is null || values.Contains(value, StringComparer.OrdinalIgnoreCase) ? null
                : $"'{value}' is not a {filter} the library uses. Use one of: {string.Join(", ", values)}.";
        }
        return Unknown("muscle", muscle, MuscleRegions.All.Concat(catalog.Select(e => e.Muscle)))
            ?? Unknown("kind of equipment", equipment, catalog.Select(e => e.Equipment).Order())
            ?? Unknown("category", category, ExerciseCategories.All)
            ?? "No exercise matches this search.";
    }
}
