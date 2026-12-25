using System.Text.Json.Nodes;
using Workout.Api.Data;

namespace Workout.Api.Services.AI.Tools;

/// Strength and volume over months, from the same service the personal API's trends read uses.
public sealed class GetTrainingTrendsTool(AppDb db, PersonalTrendsService trends) : IAiTool
{
    /// Five exercises over half a year of weeks is what one in-app result has room for.
    private const int MaxExercises = 5;
    private const int MaxPeriods = 27;

    public string Name => "get_training_trends";
    public string Description => "Get how estimated 1RM and volume moved over months: per week for 6m, per month for 1y and all. Covers the exercises asked for, or the " +
        "most-trained ones in the range. Use get_exercise_progress for one exercise's recent sets and records, and get_muscle_balance for muscle groups.";

    public JsonObject ParametersSchema => new()
    {
        ["type"] = "object",
        ["properties"] = new JsonObject
        {
            ["range"] = new JsonObject
            {
                ["type"] = "string",
                ["description"] = "'6m' (default), '1y' or 'all'."
            },
            ["exercises"] = new JsonObject
            {
                ["type"] = "array",
                ["maxItems"] = MaxExercises,
                ["items"] = new JsonObject { ["type"] = "string" },
                ["description"] = $"Up to {MaxExercises} exercise names, slugs or ids. Leave out for the most-trained exercises."
            }
        }
    };

    public string ProgressLabel(AiToolArgs args) => "Comparing your training over months...";

    public async Task<AiToolResult> ExecuteAsync(AiToolArgs args, AiToolContext context, CancellationToken cancellationToken)
    {
        var range = args.OptionalEnum("range", ["6m", "1y", "all"]) ?? "6m";
        var written = args.OptionalStrings("exercises", MaxExercises, 160);
        var ids = new List<Guid>();
        var unknown = new List<object>();
        if (written.Count > 0)
        {
            var lookup = await AiExerciseLookup.Load(db, cancellationToken);
            foreach (var name in written)
            {
                var match = await lookup.Find(name, cancellationToken);
                if (match.Exercise is { } exercise) ids.Add(exercise.Id);
                else
                {
                    context.Evidence.RecordAll(AiEvidenceLedger.Exercise, match.Closest.Select(row => row.ExerciseId));
                    unknown.Add(new { exercise = name, message = match.Reason, closest = match.Closest });
                }
            }
            if (ids.Count == 0) return AiToolResult.Of(new { found = false, unknownExercises = unknown });
        }

        var result = await trends.Get(range, context.Zone.Id, ids, cancellationToken, MaxExercises);
        context.Evidence.RecordAll(AiEvidenceLedger.Exercise, result.Exercises.Select(exercise => exercise.ExerciseId.ToString()));
        double? Weight(double? kg) => AiToolUnits.Weight(kg, context.WeightUnit);
        return AiToolResult.Of(new
        {
            found = true,
            range = result.Range,
            period = result.Bucket,
            fromDate = result.From.ToString("yyyy-MM-dd"),
            toDate = result.To.ToString("yyyy-MM-dd"),
            weightUnit = context.WeightUnit,
            unknownExercises = unknown.Count > 0 ? unknown : null,
            exercises = result.Exercises.Select(exercise => new
            {
                exerciseId = exercise.ExerciseId,
                name = exercise.Name,
                sessions = exercise.Sessions,
                firstE1rm = Weight(exercise.FirstEstimated1RmKg),
                lastE1rm = Weight(exercise.LastEstimated1RmKg),
                bestE1rm = Weight(exercise.BestEstimated1RmKg),
                bestE1rmDate = exercise.BestEstimated1RmDate?.ToString("yyyy-MM-dd"),
                volume = Weight(exercise.VolumeKg),
                // Said only when it is so: a load was not recorded, and the volume is therefore a lower bound.
                partialVolume = exercise.PartialVolume ? true : (bool?)null,
                periods = exercise.Periods.TakeLast(MaxPeriods).Select(row => new
                {
                    start = row.Start.ToString("yyyy-MM-dd"),
                    sessions = row.Sessions,
                    bestE1rm = Weight(row.BestEstimated1RmKg),
                    volume = Weight(row.VolumeKg),
                    partial = row.Partial ? true : (bool?)null
                }).ToList()
            }).ToList()
        }, truncated: result.Exercises.Any(exercise => exercise.Periods.Count > MaxPeriods));
    }
}
