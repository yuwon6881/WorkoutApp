using System.Net;
using Microsoft.Extensions.DependencyInjection;
using Workout.Api.Data;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging.Abstractions;
using Workout.Api.Services;
using Workout.Api.Services.AI;
using Workout.Api.Services.AI.Tools;
using Xunit;

namespace Workout.Tests;

/// The token-only tool gateway runs an allowlisted, read-only subset of Ask AI tools through the
/// ordinary executor, with a context that ignores the account's effort-tracking preference.
public sealed class PersonalApiToolGatewayTests
{
    private static readonly string[] Exposed =
    [
        "get_active_workout", "get_exercise_catalog", "get_exercise_progress", "get_muscle_balance",
        "get_program_overview", "get_workout_detail", "get_workout_history"
    ];

    [Fact]
    public async Task List_returns_exactly_the_allowlist_sorted_with_schemas()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var response = await app.Agent.GetAsync("/api/personal-api/tools");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.Equal("1", response.Headers.GetValues("X-Personal-Api-Tools-Version").Single());
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, body.GetProperty("version").GetInt32());
        var tools = body.GetProperty("tools").EnumerateArray().ToList();
        Assert.Equal(Exposed, tools.Select(t => t.GetProperty("name").GetString()));
        Assert.DoesNotContain(tools, t => t.GetProperty("name").GetString() == "get_nutrition_summary");
        Assert.All(tools, t =>
        {
            Assert.False(string.IsNullOrWhiteSpace(t.GetProperty("description").GetString()));
            Assert.Equal("object", t.GetProperty("parameters").GetProperty("type").GetString());
        });
    }

    [Fact]
    public async Task Run_matches_a_direct_tool_call_for_catalog_and_history()
    {
        using var app = await PersonalApiGatewayApp.Create();
        const string catalog = "{\"query\":\"bench\"}";
        using var viaGateway = await app.Run("get_exercise_catalog", body: catalog);
        Assert.Equal(HttpStatusCode.OK, viaGateway.StatusCode);
        Assert.True(viaGateway.Headers.CacheControl?.NoStore);
        Assert.Equal("1", viaGateway.Headers.GetValues("X-Personal-Api-Tools-Version").Single());
        var catalogBody = JsonNode.Parse(await viaGateway.Content.ReadAsStringAsync())!;
        Assert.True(catalogBody["ok"]!.GetValue<bool>());
        Assert.Contains("Bench press", catalogBody.ToJsonString());
        Assert.True(JsonNode.DeepEquals(await app.Direct("get_exercise_catalog", catalog), catalogBody));

        using var history = await app.Run("get_workout_history", body: null);
        Assert.Equal(HttpStatusCode.OK, history.StatusCode);
        var historyBody = JsonNode.Parse(await history.Content.ReadAsStringAsync())!;
        Assert.Equal("Push day", historyBody["data"]!["workouts"]![0]!["name"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(await app.Direct("get_workout_history", "{}"), historyBody));
    }

    [Fact]
    public async Task Run_reports_weights_in_the_account_unit()
    {
        using var app = await PersonalApiGatewayApp.Create(unit: "lb");
        using var response = await app.Run("get_workout_detail", body: $"{{\"workoutId\":\"{app.WorkoutId}\"}}");
        var set = JsonNode.Parse(await response.Content.ReadAsStringAsync())!["data"]!["exercises"]![0]!["sets"]![0]!;
        Assert.Equal(220.46, set["weight"]!.GetValue<double>());
    }

    [Fact]
    public async Task Run_waits_for_a_mutation_in_flight_like_any_other_read()
    {
        using var app = await PersonalApiGatewayApp.Create();
        // Holding the database's gate from another request stands in for a mutation in flight.
        using var scope = app.Factory.Services.CreateScope();
        var holder = scope.ServiceProvider.GetRequiredService<AppDb>();
        var gate = await MutationLock.AcquireRead(holder, default);
        var run = app.Run("get_exercise_catalog");
        Assert.NotSame(run, await Task.WhenAny(run, Task.Delay(750)));
        await gate.DisposeAsync();
        using var response = await run.WaitAsync(TimeSpan.FromSeconds(30));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("Not/AZone")]
    public async Task Run_requires_a_valid_time_zone(string? zone)
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var response = await app.Run("get_exercise_catalog", zone);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("1", response.Headers.GetValues("X-Personal-Api-Tools-Version").Single());
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.False(string.IsNullOrWhiteSpace(
            (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("message").GetString()));
    }

    [Fact]
    public async Task Cookie_sessions_cannot_use_either_route()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var list = await app.Browser.GetAsync("/api/personal-api/tools");
        Assert.Equal(HttpStatusCode.Forbidden, list.StatusCode);
        Assert.NotNull((await list.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("message").GetString());
        using var run = await app.Run("get_exercise_catalog", client: app.Browser);
        Assert.Equal(HttpStatusCode.Forbidden, run.StatusCode);
        Assert.NotNull((await run.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("message").GetString());
    }

    [Theory]
    [InlineData("no_such_tool")]
    [InlineData("get_nutrition_summary")]
    [InlineData("get_next_workout")]
    [InlineData("get_training_trends")]
    public async Task Unknown_and_excluded_tools_are_not_found(string name)
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var response = await app.Run(name);
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.NotNull((await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("message").GetString());
    }

    [Theory]
    [InlineData("{\"limit\":99}")]
    [InlineData("not json")]
    [InlineData("[1]")]
    public async Task Invalid_arguments_are_a_bad_request(string body)
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var response = await app.Run("get_exercise_catalog", body: body);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.NotNull((await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("message").GetString());
    }

    [Fact]
    public async Task Effort_is_shown_even_when_the_account_does_not_track_rir()
    {
        using var app = await PersonalApiGatewayApp.Create(trackRir: false);
        using var response = await app.Run("get_workout_detail", body: $"{{\"workoutId\":\"{app.WorkoutId}\"}}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var set = JsonNode.Parse(await response.Content.ReadAsStringAsync())!["data"]!["exercises"]![0]!["sets"]![0]!;
        Assert.Equal("2", set["rir"]!.GetValue<string>());
        Assert.Equal(8, set["rpe"]!.GetValue<double>());
    }

    [Theory]
    [InlineData(AiToolFailureKind.UnknownTool, 404)]
    [InlineData(AiToolFailureKind.InvalidArguments, 400)]
    [InlineData(AiToolFailureKind.TooLarge, 422)]
    [InlineData(AiToolFailureKind.BudgetExhausted, 500)]
    [InlineData(AiToolFailureKind.ServerError, 500)]
    public void Failure_kinds_map_to_documented_statuses(AiToolFailureKind kind, int status)
        => Assert.Equal(status, PersonalApiToolGateway.StatusFor(kind));

    [Fact]
    public async Task Executor_reports_a_typed_failure_kind_for_every_failure_path()
    {
        var registry = new AiToolRegistry([new Probe()]);
        var executor = new AiToolExecutor(registry, NullLogger<AiToolExecutor>.Instance);
        AiToolContext Context(int calls = 8, int perResult = 12_000)
            => new("kg", new DateOnly(2026, 9, 30), new AiTurnBudget(calls, 100_000, perResult));
        async Task<AiToolFailureKind> Kind(string tool, string args, AiToolContext context)
            => (await executor.ExecuteAsync(new AiFunctionCall("c", tool, args), context, default)).FailureKind;

        Assert.Equal(AiToolFailureKind.None, await Kind("probe", "{}", Context()));
        Assert.Equal(AiToolFailureKind.UnknownTool, await Kind("missing", "{}", Context()));
        Assert.Equal(AiToolFailureKind.InvalidArguments, await Kind("probe", "oops", Context()));
        Assert.Equal(AiToolFailureKind.InvalidArguments, await Kind("probe", "{\"mode\":\"argument\"}", Context()));
        Assert.Equal(AiToolFailureKind.ServerError, await Kind("probe", "{\"mode\":\"crash\"}", Context()));
        Assert.Equal(AiToolFailureKind.TooLarge, await Kind("probe", "{\"mode\":\"big\"}", Context(perResult: 100)));
        Assert.Equal(AiToolFailureKind.BudgetExhausted, await Kind("probe", "{\"mode\":\"again\"}", Context(calls: 0)));
    }

    private sealed class Probe : IAiTool
    {
        public string Name => "probe";
        public string Description => "Test";
        public JsonObject ParametersSchema => new() { ["type"] = "object" };
        public string ProgressLabel(AiToolArgs args) => "Checking";
        public Task<AiToolResult> ExecuteAsync(AiToolArgs args, AiToolContext context, CancellationToken ct)
        {
            switch (args.OptionalString("mode"))
            {
                case "argument": throw new AiToolArgumentException("bad");
                case "crash": throw new InvalidOperationException("boom");
                case "big": return Task.FromResult(AiToolResult.Of(new { text = new string('x', 1000) }));
                default: return Task.FromResult(AiToolResult.Of(new { ok = 1 }));
            }
        }
    }
}
