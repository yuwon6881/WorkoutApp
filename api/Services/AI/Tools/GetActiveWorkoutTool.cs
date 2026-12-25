using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;

namespace Workout.Api.Services.AI.Tools;

public sealed class GetActiveWorkoutTool : IAiTool
{
    private readonly AppDb _db;

    public GetActiveWorkoutTool(AppDb db)
    {
        _db = db;
    }

    public string Name => "get_active_workout";
    public string Description => "Get the workout in progress, if there is one: every exercise and set with its target, what is logged so far, and the app's suggested weight and reps. A suggestionReason holds for the sets after it until another is given.";

    public JsonObject ParametersSchema => new()
    {
        ["type"] = "object",
        ["properties"] = new JsonObject()
    };

    public string ProgressLabel(AiToolArgs args) => "Checking active workout in progress...";

    public async Task<AiToolResult> ExecuteAsync(AiToolArgs args, AiToolContext context, CancellationToken cancellationToken)
    {
        var activeWorkout = await _db.Workouts.AsNoTracking()
            .Where(w => w.Active)
            .FirstOrDefaultAsync(cancellationToken);

        if (activeWorkout == null)
        {
            return AiToolResult.Of(new
            {
                hasActiveWorkout = false,
                message = "There is no workout session currently in progress."
            });
        }

        context.Evidence.Record(AiEvidenceLedger.Workout, activeWorkout.Id.ToString());

        var reader = new SessionToolReader(_db, context);
        var exercises = (await reader.Load([activeWorkout.Id], withSuggestions: true, cancellationToken))[activeWorkout.Id].Select(reader.Describe).ToList();
        context.Evidence.RecordAll(AiEvidenceLedger.Exercise, exercises.Select(exercise => exercise.ExerciseId));

        return AiToolResult.Of(new
        {
            hasActiveWorkout = true,
            weightUnit = context.WeightUnit,
            workoutId = activeWorkout.Id.ToString(),
            name = activeWorkout.Name,
            note = AiToolText.Note(activeWorkout.Note, SessionToolReader.NoteLength),
            startedAt = context.LocalTime(activeWorkout.StartedAt),
            elapsedMinutes = SessionDuration.Minutes(activeWorkout),
            restStatus = activeWorkout.RestStatus,
            exercises
        });
    }
}
