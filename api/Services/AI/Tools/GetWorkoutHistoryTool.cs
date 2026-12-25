using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;

namespace Workout.Api.Services.AI.Tools;

public sealed class GetWorkoutHistoryTool : IAiTool
{
    private readonly AppDb _db;

    public GetWorkoutHistoryTool(AppDb db)
    {
        _db = db;
    }

    public string Name => "get_workout_history";
    // Twenty workouts must stay inside the tool-result bound; the full note is in get_workout_detail.
    private const int HistoryNoteLength = 160;

    public string Description => "Get recent completed workouts, filtered and dated by completion in local time, with start date, duration, the user's workout note (shortened), and exercise summary.";

    public JsonObject ParametersSchema => new()
    {
        ["type"] = "object",
        ["properties"] = new JsonObject
        {
            ["limit"] = new JsonObject
            {
                ["type"] = "integer",
                ["description"] = "Number of recent workouts to return (1-20, default 5)."
            },
            ["fromDate"] = new JsonObject
            {
                ["type"] = "string",
                ["description"] = "Optional start date in yyyy-MM-dd format."
            },
            ["toDate"] = new JsonObject
            {
                ["type"] = "string",
                ["description"] = "Optional end date in yyyy-MM-dd format."
            }
        }
    };

    public string ProgressLabel(AiToolArgs args) => "Looking up your workout history...";

    public async Task<AiToolResult> ExecuteAsync(AiToolArgs args, AiToolContext context, CancellationToken cancellationToken)
    {
        var limit = args.OptionalInt("limit", 1, 20) ?? 5;
        var fromDate = args.OptionalDate("fromDate");
        var toDate = args.OptionalDate("toDate");
        if (fromDate > toDate) throw new AiToolArgumentException("fromDate must not be after toDate.");

        var query = _db.Workouts.AsNoTracking()
            .Where(w => !w.Active && w.FinishedAt != null);

        if (fromDate.HasValue)
        {
            var startUtc = context.DayStartUtc(fromDate.Value);
            query = query.Where(w => w.FinishedAt >= startUtc);
        }
        if (toDate.HasValue)
        {
            var endUtc = context.DayStartUtc(toDate.Value.AddDays(1));
            query = query.Where(w => w.FinishedAt < endUtc);
        }

        var totalMatches = await query.CountAsync(cancellationToken);
        var workouts = await query
            .OrderByDescending(w => w.FinishedAt).ThenByDescending(w => w.Id)
            .Take(limit)
            .WithoutSnapshots().ToListAsync(cancellationToken);

        if (workouts.Count == 0)
        {
            return AiToolResult.Of(new { workouts = Array.Empty<object>(), message = "No completed workouts found." });
        }

        var workoutIds = workouts.Select(w => w.Id).ToList();
        context.Evidence.RecordAll(AiEvidenceLedger.Workout, workoutIds.Select(id => id.ToString()));

        var exercisesBySession = await new SessionToolReader(_db, context).Load(workoutIds, withSuggestions: false, cancellationToken);

        var result = workouts.Select(w =>
        {
            var exerciseSummaries = exercisesBySession[w.Id].Select(e =>
            {
                var doneSets = e.Working.Where(set => set.Done).ToList();
                // Bodyweight and unloaded sets tie at zero tonnage; the most reps (or longest hold) is their top set.
                var topSet = doneSets
                    .OrderByDescending(s => (s.WeightKg ?? 0) * (s.Reps ?? 0))
                    .ThenByDescending(s => s.Reps ?? 0)
                    .ThenByDescending(s => s.DurationSeconds ?? 0)
                    .FirstOrDefault();

                return new
                {
                    name = e.Exercise.NameSnapshot,
                    weightBasis = e.WeightBasis,
                    completedSets = doneSets.Count,
                    topSet = topSet == null ? null : new
                    {
                        weight = AiToolUnits.Weight(topSet.WeightKg, context.WeightUnit),
                        reps = topSet.Reps,
                        rir = AiSetText.Reserve(topSet.Rir, topSet.Rpe, context.TrackRir),
                        rpe = context.TrackRir ? topSet.Rpe : null,
                        durationSeconds = topSet.DurationSeconds
                    }
                };
            }).ToList();

            return new
            {
                workoutId = w.Id.ToString(),
                name = w.Name,
                date = context.LocalDate(w.FinishedAt!.Value).ToString("yyyy-MM-dd"),
                startedDate = context.LocalDate(w.StartedAt).ToString("yyyy-MM-dd"),
                durationMinutes = SessionDuration.Minutes(w),
                note = AiToolText.Note(w.Note, HistoryNoteLength),
                exerciseCount = exerciseSummaries.Count,
                exercises = exerciseSummaries
            };
        }).ToList();

        return AiToolResult.Of(new
        {
            weightUnit = context.WeightUnit,
            totalMatches,
            count = result.Count,
            workouts = result
        }, truncated: totalMatches > limit);
    }
}
