using System.Text.Json.Nodes;
using Workout.Api.Data;

namespace Workout.Api.Services.AI.Tools;

/// The next training day as Start would open it, from the same service the personal API's next-workout read uses.
public sealed class GetNextWorkoutTool(AppDb db, PersonalNextWorkoutService next) : IAiTool
{
    public string Name => "get_next_workout";
    public string Description => "Get the next workout the user is due to do: its exercises and sets with their targets, and the weight, reps and RIR the app " +
        "would suggest if it were started now, with the reason. A reason holds for the sets after it until another is given.";

    public JsonObject ParametersSchema => new() { ["type"] = "object", ["properties"] = new JsonObject() };

    public string ProgressLabel(AiToolArgs args) => "Planning your next workout...";

    public async Task<AiToolResult> ExecuteAsync(AiToolArgs args, AiToolContext context, CancellationToken cancellationToken)
    {
        var plan = await next.Get(cancellationToken);
        context.Evidence.Record(AiEvidenceLedger.Program, plan.Program?.Id.ToString());
        context.Evidence.Record(AiEvidenceLedger.Workout, plan.ActiveWorkout?.Id.ToString());
        context.Evidence.Record(AiEvidenceLedger.Template, plan.Workout?.TemplateId.ToString());
        context.Evidence.RecordAll(AiEvidenceLedger.Exercise, plan.Workout?.Exercises.Select(exercise => exercise.ExerciseId?.ToString()) ?? []);
        var ids = plan.Workout?.Exercises.Select(exercise => exercise.ExerciseId).ToList() ?? [];
        var timed = await CatalogService.TrackingModesFor(db, ids, cancellationToken);
        var bases = await ExerciseWeightBasis.Read(db, ids, cancellationToken);

        return AiToolResult.Of(new
        {
            status = plan.Status,
            message = plan.Message,
            source = plan.Source,
            weightUnit = context.WeightUnit,
            program = plan.Program is not { } program ? null : new { id = program.Id, name = program.Name, currentWeek = program.CurrentWeek, totalWeeks = program.Weeks },
            workoutInProgress = plan.ActiveWorkout is not { } open ? null : new { id = open.Id, name = open.Name, startedAt = context.LocalTime(open.StartedAt) },
            workout = plan.Workout is not { } day ? null : new
            {
                templateId = day.TemplateId,
                name = day.Name,
                focus = string.IsNullOrWhiteSpace(day.Focus) ? null : day.Focus,
                week = day.Week,
                exercises = day.Exercises.Select(exercise => new
                {
                    exerciseId = exercise.ExerciseId,
                    name = exercise.Name,
                    weightBasis = exercise.ExerciseId is { } id && bases.TryGetValue(id, out var basis) ? basis : null,
                    note = AiToolText.Note(exercise.Note, SessionToolReader.NoteLength),
                    restSeconds = exercise.RestSeconds,
                    superset = exercise.SupersetGroup,
                    sets = Sets(exercise, exercise.ExerciseId is { } known && timed.ContainsKey(known), context)
                }).ToList()
            }
        });
    }

    private static List<object> Sets(PersonalPlannedExercise exercise, bool timed, AiToolContext context)
    {
        var rows = new List<object>(exercise.Sets.Count);
        string? lastReason = null;
        foreach (var set in exercise.Sets)
        {
            var given = set.LoadUnknownReason ?? set.Reason;
            var reason = given == lastReason ? null : given;
            lastReason = given ?? lastReason;
            rows.Add(new
            {
                setNumber = set.Position + 1,
                workingSet = set.WorkingSet,
                warmup = set.Warmup ? true : (bool?)null,
                target = set.Prescription is not { } plan ? null
                    : AiSetText.Target(plan.RepMin, plan.RepMax, plan.RepsText, plan.Rir, plan.TargetRpe, timed, context.TrackRir),
                plannedLoad = set.Prescription?.LoadText,
                suggestedWeight = AiToolUnits.Weight(set.SuggestedLoadKg, context.WeightUnit),
                suggestedReps = set.SuggestedReps,
                suggestedRir = AiSetText.Reserve(set.SuggestedRir, set.SuggestedRpe, context.TrackRir),
                reason
            });
        }
        return rows;
    }
}
