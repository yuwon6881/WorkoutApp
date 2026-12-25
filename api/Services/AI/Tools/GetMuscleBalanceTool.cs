using System.Text.Json.Nodes;
using Workout.Api.Services;

namespace Workout.Api.Services.AI.Tools;

public sealed class GetMuscleBalanceTool : IAiTool
{
    private readonly MuscleBalanceService _muscleBalanceService;

    public GetMuscleBalanceTool(MuscleBalanceService muscleBalanceService)
    {
        _muscleBalanceService = muscleBalanceService;
    }

    public string Name => "get_muscle_balance";
    public string Description => "Get muscle balance and training volume distribution across muscle groups over a time window, from the last week to all time. The user's own time zone decides which day a workout counts for.";

    public JsonObject ParametersSchema => new()
    {
        ["type"] = "object",
        ["properties"] = new JsonObject
        {
            ["range"] = new JsonObject
            {
                ["type"] = "string",
                ["description"] = "Time window: " + string.Join(", ", MuscleBalanceService.Ranges.Select(range =>
                    range.Days is { } days ? $"'{range.Range}' (last {days} days)" : $"'{range.Range}' (since the first workout)")) + ". Default is '1m'."
            }
        }
    };

    public string ProgressLabel(AiToolArgs args) => "Analyzing muscle training balance...";

    public async Task<AiToolResult> ExecuteAsync(AiToolArgs args, AiToolContext context, CancellationToken cancellationToken)
    {
        var range = args.OptionalEnum("range", [.. MuscleBalanceService.Ranges.Select(known => known.Range)]) ?? "1m";
        var view = await _muscleBalanceService.Balance(range, context.Zone.Id, cancellationToken);

        var muscles = view.Muscles.Select(m => new
        {
            muscle = m.Muscle,
            totalSets = Math.Round(m.Sets, 1),
            primarySets = Math.Round(m.PrimarySets, 1),
            secondarySets = Math.Round(m.SecondarySets, 1),
            sessions = m.Sessions,
            lastTrainedDate = m.LastTrainedDate?.ToString("yyyy-MM-dd")
        }).ToList();

        return AiToolResult.Of(new
        {
            range = view.Range,
            fromDate = view.From.ToString("yyyy-MM-dd"),
            toDate = view.To.ToString("yyyy-MM-dd"),
            weeks = Math.Round(view.Weeks, 1),
            totalSessions = view.Sessions,
            totalSets = Math.Round(view.TotalSets, 1),
            unattributedSets = Math.Round(view.UnattributedSets, 1),
            muscles
        });
    }
}
