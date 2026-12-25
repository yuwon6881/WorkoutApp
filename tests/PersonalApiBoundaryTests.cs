using System.Net;
using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Workout.Api.Endpoints;
using Workout.Api.Services;
using Workout.Api.Services.AI.Tools;
using Xunit;

namespace Workout.Tests;

/// What a personal token may and may not reach, and the contract that external agents rely on.
public sealed class PersonalApiBoundaryTests
{
    private const string Gateway = "/api/personal-api/tools";
    private const string GatewayRun = "/api/personal-api/tools/{name}";

    [Theory]
    [InlineData("GET", "/api/ai/conversation")]
    [InlineData("DELETE", "/api/ai/conversation")]
    [InlineData("POST", "/api/ai/chat")]
    [InlineData("POST", "/api/ai/chat/stream")]
    public async Task A_token_cannot_reach_ask_ai(string method, string path)
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var request = new HttpRequestMessage(new HttpMethod(method), path);
        if (method == "POST") request.Content = new StringContent("{}", Encoding.UTF8, "application/json");
        using var response = await app.Agent.SendAsync(request);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task A_token_is_refused_for_head_unmarked_get_and_unmarked_post()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using (var head = await app.Agent.SendAsync(new HttpRequestMessage(HttpMethod.Head, "/api/programs")))
            Assert.Equal(HttpStatusCode.Forbidden, head.StatusCode);
        using (var head = await app.Agent.SendAsync(new HttpRequestMessage(HttpMethod.Head, Gateway)))
            Assert.Equal(HttpStatusCode.Forbidden, head.StatusCode);
        using (var unmarked = await app.Agent.GetAsync("/api/personal-api-tokens"))
            Assert.Equal(HttpStatusCode.Forbidden, unmarked.StatusCode);
        using (var unmarked = await app.Agent.GetAsync("/api/bootstrap"))
            Assert.Equal(HttpStatusCode.Forbidden, unmarked.StatusCode);
        using (var post = await app.Agent.PostAsJsonAsync("/api/workouts", new { }))
            Assert.Equal(HttpStatusCode.Forbidden, post.StatusCode);
        // The run marker permits POST on the run route only: not on the list route, not as a GET.
        using (var post = await app.Agent.PostAsJsonAsync(Gateway, new { }))
            Assert.Equal(HttpStatusCode.Forbidden, post.StatusCode);
        using (var get = await app.Agent.GetAsync(Gateway + "/get_exercise_catalog?timeZone=UTC"))
            Assert.Equal(HttpStatusCode.Forbidden, get.StatusCode);
    }

    [Fact]
    public async Task OpenApi_paths_equal_the_marked_routes_plus_the_gateway()
    {
        using var app = await PersonalApiGatewayApp.Create();
        var spec = await app.Agent.GetFromJsonAsync<JsonElement>("/api/personal-api/openapi.json");
        var documented = spec.GetProperty("paths").EnumerateObject().Select(p => p.Name).ToHashSet();

        var endpoints = app.Factory.Services.GetServices<EndpointDataSource>().SelectMany(s => s.Endpoints)
            .OfType<RouteEndpoint>().ToList();
        var marked = endpoints
            .Where(e => PersonalApiTokenEndpoints.IsPersonalReadRoute(e) || PersonalApiTokenEndpoints.IsToolRunRoute(e) || PersonalApiTokenEndpoints.IsProgramCreationRoute(e))
            .Select(e => Regex.Replace(e.RoutePattern.RawText!, @"\{(\w+):[^}]+\}", "{$1}"))
            .ToHashSet();

        Assert.Contains(GatewayRun, marked);
        Assert.Contains(Gateway, marked);
        Assert.Equal(marked.Order(), documented.Order());
        // The tool run and the three program routes are the only POSTs; every other documented operation is a read.
        string[] posts = [GatewayRun, "/api/exercises/custom", PersonalApiProgramEndpoints.Check, PersonalApiProgramEndpoints.Create];
        Assert.Equal(posts.Order(), endpoints.Where(e => PersonalApiTokenEndpoints.IsToolRunRoute(e) || PersonalApiTokenEndpoints.IsProgramCreationRoute(e))
            .Select(e => e.RoutePattern.RawText!).Order());
        foreach (var path in spec.GetProperty("paths").EnumerateObject())
            Assert.Equal(new[] { posts.Contains(path.Name) ? "post" : "get" }, path.Value.EnumerateObject().Select(o => o.Name));
    }

    [Fact]
    public async Task Gateway_tool_names_and_parameter_schemas_match_the_golden_file()
    {
        using var app = await PersonalApiGatewayApp.Create();
        var list = await app.Agent.GetFromJsonAsync<JsonElement>(Gateway);
        var actual = new JsonArray(list.GetProperty("tools").EnumerateArray().Select(tool => (JsonNode)new JsonObject
        {
            ["name"] = tool.GetProperty("name").GetString(),
            ["parameters"] = WithoutDescriptions(JsonNode.Parse(tool.GetProperty("parameters").GetRawText())!)
        }).ToArray());
        var text = actual.ToJsonString(new JsonSerializerOptions { WriteIndented = true }).ReplaceLineEndings("\n") + "\n";
        var path = GoldenPath();
        if (Environment.GetEnvironmentVariable("UPDATE_GOLDEN") == "1") await File.WriteAllTextAsync(path, text);
        Assert.True(File.Exists(path), "Create the golden file by running this test with UPDATE_GOLDEN=1.");
        var golden = JsonNode.Parse(await File.ReadAllTextAsync(path))!;
        Assert.True(JsonNode.DeepEquals(golden, actual),
            "A gateway tool name or parameter schema changed. Update tests/fixtures/personal-api-tools.golden.json deliberately " +
            "(UPDATE_GOLDEN=1) after considering the X-Personal-Api-Tools-Version contract.");
    }

    [Fact]
    public async Task Every_registered_tool_is_allowed_or_excluded_with_a_reason()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var scope = app.Factory.Services.CreateScope();
        var registered = scope.ServiceProvider.GetRequiredService<AiToolRegistry>().Tools.Select(t => t.Name).ToHashSet();
        var allowed = PersonalApiToolGateway.Allowed;
        var excluded = PersonalApiToolGateway.Excluded;

        Assert.Empty(allowed.Intersect(excluded.Keys));
        Assert.Equal(registered.Order(), allowed.Concat(excluded.Keys).Order());
        Assert.All(excluded, entry => Assert.False(string.IsNullOrWhiteSpace(entry.Value)));
        Assert.Equal(["get_next_workout", "get_nutrition_summary", "get_training_trends"], excluded.Keys.Order());
    }

    private static JsonNode WithoutDescriptions(JsonNode node)
    {
        switch (node)
        {
            case JsonObject obj:
                var copy = new JsonObject();
                // A property literally named "description" is data, not documentation.
                var isSchemaNode = obj["type"] is JsonValue || obj["properties"] is JsonObject;
                foreach (var (key, value) in obj)
                {
                    if (isSchemaNode && key == "description" && value is JsonValue) continue;
                    copy[key] = value is null ? null : WithoutDescriptions(value);
                }
                return copy;
            case JsonArray array:
                return new JsonArray(array.Select(item => item is null ? null : WithoutDescriptions(item)).ToArray());
            default:
                return node.DeepClone();
        }
    }

    private static string GoldenPath([CallerFilePath] string source = "")
        => Path.Combine(Path.GetDirectoryName(source)!, "fixtures", "personal-api-tools.golden.json");
}
