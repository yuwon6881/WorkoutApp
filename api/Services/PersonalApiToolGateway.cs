using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services.AI;
using Workout.Api.Services.AI.Tools;

namespace Workout.Api.Services;

/// Runs an allowlisted, read-only subset of the Ask AI tools for a personal API token, through the
/// same executor the assistant uses. A tool never mutates data, so the gateway adds no writes.
public sealed class PersonalApiToolGateway(AppDb db, AiToolRegistry registry, AiToolExecutor executor)
{
    public const int Version = 1;
    public const string VersionHeader = "X-Personal-Api-Tools-Version";

    // One call and a result bound well above the in-app 12,000 characters, which exists to protect a
    // model's context rather than an HTTP client.
    private const int MaxResultCharacters = 100_000;

    /// Every registered tool must appear here or in <see cref="Excluded"/>; a test enforces it so a
    /// new tool forces an explicit decision about external access.
    public static IReadOnlySet<string> Allowed { get; } = new HashSet<string>(StringComparer.Ordinal)
    {
        "get_workout_history", "get_workout_detail", "get_exercise_progress", "get_exercise_catalog",
        "get_program_overview", "get_muscle_balance", "get_active_workout"
    };

    public static IReadOnlyDictionary<string, string> Excluded { get; } = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["get_nutrition_summary"] = "Calls the Nutrition app on the user's behalf, which a Workout token must not trigger.",
        ["get_next_workout"] = "A token already reads the same plan at GET /api/personal-api/next-workout.",
        ["get_training_trends"] = "A token already reads the same trends at GET /api/personal-api/trends."
    };

    public static int StatusFor(AiToolFailureKind kind) => kind switch
    {
        AiToolFailureKind.UnknownTool => StatusCodes.Status404NotFound,
        AiToolFailureKind.InvalidArguments => StatusCodes.Status400BadRequest,
        AiToolFailureKind.TooLarge => StatusCodes.Status422UnprocessableEntity,
        _ => StatusCodes.Status500InternalServerError
    };

    public JsonObject List()
    {
        var tools = new JsonArray();
        foreach (var tool in registry.Tools.Where(t => Allowed.Contains(t.Name)))
        {
            tools.Add(new JsonObject
            {
                ["name"] = tool.Name,
                ["description"] = tool.Description,
                ["parameters"] = tool.ParametersSchema
            });
        }
        return new JsonObject { ["version"] = Version, ["tools"] = tools };
    }

    /// The zone is required on a run because tools date their answers in local time.
    public static TimeZoneInfo ParseZone(string? timeZone, bool required)
    {
        if (string.IsNullOrWhiteSpace(timeZone))
        {
            Validation.Require(!required, "A valid IANA time zone is required.");
            return TimeZoneInfo.Utc;
        }
        Validation.Require(TimeZoneInfo.TryFindSystemTimeZoneById(timeZone.Trim(), out var zone),
            "A valid IANA time zone is required.");
        return zone!;
    }

    public async Task<PersonalToolRun> Run(string name, string? argumentsJson, TimeZoneInfo zone, CancellationToken ct)
    {
        if (!Allowed.Contains(name) || registry.Find(name) is null)
            return PersonalToolRun.Failed(StatusFor(AiToolFailureKind.UnknownTool), $"Unknown tool '{name}'. List the available tools with GET {Paths.Tools}.");
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == db.CurrentUser, ct);
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, zone));
        // Tokens ignore the effort-tracking preference by design: the user made the token on purpose.
        var context = new AiToolContext(user?.Unit ?? "kg", today,
            new AiTurnBudget(maxToolCalls: 1, MaxResultCharacters, MaxResultCharacters), zone.Id, trackRir: true);
        var execution = await executor.ExecuteAsync(new AiFunctionCall("personal-api", name, argumentsJson ?? "{}"), context, ct);
        if (execution.Succeeded) return PersonalToolRun.Ok(execution.Output);
        var message = JsonNode.Parse(execution.Output)?["error"]?.GetValue<string>() ?? "The tool could not run.";
        return PersonalToolRun.Failed(StatusFor(execution.FailureKind), message);
    }

    public static class Paths
    {
        public const string Tools = "/api/personal-api/tools";
        public const string Run = "/api/personal-api/tools/{name}";
    }
}

public sealed record PersonalToolRun(int Status, string Body)
{
    public static PersonalToolRun Ok(string body) => new(StatusCodes.Status200OK, body);
    public static PersonalToolRun Failed(int status, string message)
        => new(status, new JsonObject { ["message"] = message }.ToJsonString());
}
