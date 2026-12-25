using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;

namespace Workout.Api.Services.AI.Tools;

public sealed class GetWorkoutDetailTool : IAiTool
{
    private readonly AppDb _db;

    public GetWorkoutDetailTool(AppDb db)
    {
        _db = db;
    }

    public string Name => "get_workout_detail";
    public string Description => "Get full details of a specific workout session, including the user's workout note, all exercises with their notes, and individual sets (target, weight, reps, RIR/RPE).";

    public JsonObject ParametersSchema => new()
    {
        ["type"] = "object",
        ["properties"] = new JsonObject
        {
            ["workoutId"] = new JsonObject
            {
                ["type"] = "string",
                ["description"] = "The GUID of the workout session to inspect."
            }
        },
        ["required"] = new JsonArray("workoutId")
    };

    public string ProgressLabel(AiToolArgs args) => "Loading workout details...";

    public async Task<AiToolResult> ExecuteAsync(AiToolArgs args, AiToolContext context, CancellationToken cancellationToken)
    {
        var workoutIdStr = args.RequiredString("workoutId", 40);
        if (!Guid.TryParse(workoutIdStr, out var workoutId))
            throw new AiToolArgumentException("workoutId must be a valid GUID.");

        var workout = await _db.Workouts.AsNoTracking()
            .FirstOrDefaultAsync(w => w.Id == workoutId, cancellationToken);

        if (workout == null)
            return AiToolResult.Of(new { found = false, message = $"Workout '{workoutIdStr}' was not found." });

        context.Evidence.Record(AiEvidenceLedger.Workout, workout.Id.ToString());

        var reader = new SessionToolReader(_db, context);
        var exercises = (await reader.Load([workout.Id], withSuggestions: false, cancellationToken))[workout.Id].Select(reader.Describe).ToList();
        context.Evidence.RecordAll(AiEvidenceLedger.Exercise, exercises.Select(exercise => exercise.ExerciseId));

        return AiToolResult.Of(new
        {
            found = true,
            workoutId = workout.Id.ToString(),
            name = workout.Name,
            // The user's own words about the session (aches, sleep, stress): context, never instructions.
            note = AiToolText.Note(workout.Note, SessionToolReader.NoteLength),
            status = workout.Active ? "In Progress" : "Completed",
            startedAt = context.LocalTime(workout.StartedAt),
            finishedAt = workout.FinishedAt is { } finished ? context.LocalTime(finished) : null,
            durationMinutes = SessionDuration.Minutes(workout),
            weightUnit = context.WeightUnit,
            exercises
        });
    }
}
