using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services.AI.Tools;

public sealed class GetExerciseProgressTool : IAiTool
{
    private readonly AppDb _db;
    private readonly ExerciseService _exercises;

    public GetExerciseProgressTool(AppDb db, ExerciseService? exercises = null)
    {
        _db = db;
        _exercises = exercises ?? new ExerciseService(db);
    }

    private const int SessionLimit = 5;
    private const int FocusedSessionLimit = 10;
    private const int MaxSetNumber = 20;

    private const string HowToRead =
        "set is the working-set number; compare a set only with the same set in other sessions. " +
        "suggestedWeight/suggestedReps are what the app recommended when that session started, and suggestionReason explains why. " +
        "earlierSetsPastTargetBy is how many reps closer to failure than prescribed an earlier set of the same exercise went in that session; " +
        "a lower result on a later set after that is carried-over fatigue, not lost strength. " +
        "allTimeRecords cover every completed session of the exercise, not only those listed; a full-bodyweight movement's " +
        "weight there is bodyweight plus added load, and technique sets do not count toward records. A timed set counts only toward longestHold and heaviestHold, which last 'seconds'. " +
        "The next recommendation is calculated when the next workout starts.";

    public string Name => "get_exercise_progress";
    public string Description =>
        "Get the progression of one exercise set by set: each working set's weight, reps, and RIR across recent sessions, " +
        "its target, the app's suggestion and reason, effort carried over from earlier sets, the live suggestion in a workout " +
        "in progress, the estimated 1RM trend, and all-time records (best estimated 1RM, heaviest set, most reps, " +
        "best session volume, longest and heaviest timed hold, each dated). Pass setNumber to focus on one working set across more sessions. " +
        "When no exercise has the name, found is false and closest lists what the user may mean.";

    public JsonObject ParametersSchema => new()
    {
        ["type"] = "object",
        ["properties"] = new JsonObject
        {
            ["exercise"] = new JsonObject
            {
                ["type"] = "string",
                ["description"] = "The exercise name, slug or id (e.g., 'Bench Press', 'barbell-bench-press')."
            },
            ["setNumber"] = new JsonObject
            {
                ["type"] = "integer",
                ["minimum"] = 1,
                ["maximum"] = MaxSetNumber,
                ["description"] = "Optional working-set number (1 = first working set) to follow one set across sessions."
            }
        },
        ["required"] = new JsonArray("exercise")
    };

    public string ProgressLabel(AiToolArgs args) =>
        $"Checking progress for {args.OptionalString("exercise") ?? "exercise"}...";

    public async Task<AiToolResult> ExecuteAsync(AiToolArgs args, AiToolContext context, CancellationToken cancellationToken)
    {
        var input = args.RequiredString("exercise", 160).Trim();
        var setNumber = args.OptionalInt("setNumber", 1, MaxSetNumber);
        var match = await (await AiExerciseLookup.Load(_db, cancellationToken)).Find(input, cancellationToken);
        var known = match.Exercise;
        var exerciseId = known?.Id;
        var exerciseName = known?.Name ?? input;

        var history = new ExerciseSetHistory(_db, context);
        var (sessions, more) = await history.Completed(exerciseId, exerciseName, setNumber,
            setNumber is null ? SessionLimit : FocusedSessionLimit, cancellationToken);
        var current = await history.Active(exerciseId, exerciseName, setNumber, cancellationToken);
        // A movement the library never knew can still have been trained, under the name it was written with.
        if (known is null && sessions.Count == 0 && current is null)
        {
            context.Evidence.RecordAll(AiEvidenceLedger.Exercise, match.Closest.Select(exercise => exercise.ExerciseId));
            return AiToolResult.Of(new { found = false, exercise = input, message = match.Reason, closest = match.Closest });
        }
        if (known is not null) context.Evidence.RecordAll(AiEvidenceLedger.Exercise, [known.Id.ToString(), known.Slug]);
        context.Evidence.RecordAll(AiEvidenceLedger.Workout, sessions.Select(session => session.WorkoutId));
        context.Evidence.Record(AiEvidenceLedger.Workout, current?.WorkoutId);

        var nameKey = CatalogService.Normalize(input);
        var loadModel = known?.LoadModel ?? LoadModels.External;
        var externalHelp = loadModel == LoadModels.External && ResistanceVariant.LoadIsHelp(loadModel, ResistanceModes.External, exerciseName);
        var progress = externalHelp ? null : await _db.Progress.AsNoTracking().FirstOrDefaultAsync(row => known != null
            ? row.ExerciseId == known.Id && row.NameKey == ""
            : row.ExerciseId == Guid.Empty && row.NameKey == nameKey, cancellationToken);
        // Name-only history has no exercise identity, so it has no record set to read.
        var records = exerciseId is { } id
            ? await ExerciseRecordsSummary.Read(_exercises, id, context.WeightUnit, context.Zone, cancellationToken)
            : null;

        return AiToolResult.Of(new
        {
            found = true,
            exercise = exerciseName,
            exerciseId,
            slug = known?.Slug,
            muscle = known?.Muscle,
            weightUnit = context.WeightUnit,
            weightBasis = known?.WeightBasis ?? WeightBases.Total,
            rirTracked = context.TrackRir,
            setNumber,
            progression = progress == null ? null : new
            {
                trendE1rm = AiToolUnits.Weight(progress.TrendE1rmKg, context.WeightUnit),
                lastE1rm = AiToolUnits.Weight(progress.LastE1rmKg, context.WeightUnit),
                sessionsBelowTrend = progress.Stalls
            },
            allTimeRecords = records,
            sessions,
            currentWorkout = current,
            howToRead = HowToRead
        }, truncated: more);
    }
}
