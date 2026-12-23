using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Workout.Api.Data;
using Xunit;

namespace Workout.Tests;

/// Creating programs with a personal token: who may, what it can never reach, and what a retry does.
public sealed class PersonalApiProgramTests
{
    private const string Programs = "/api/personal-api/programs";
    private const string Check = Programs + "/check";
    private const string Guide = Programs + "/guide";
    private const string Match = "/api/personal-api/exercises/match";
    private const string Custom = "/api/exercises/custom";
    private static readonly string Document = ProgramDocumentFixture.OneDay();

    [Fact]
    public async Task A_token_is_read_only_unless_it_was_created_with_the_permission()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var creator = await Token(app, "Creator", canCreatePrograms: true);
        var tokens = (await app.Browser.GetFromJsonAsync<JsonElement>("/api/personal-api-tokens")).EnumerateArray()
            .ToDictionary(token => token.GetProperty("name").GetString()!, token => token.GetProperty("canCreatePrograms").GetBoolean());
        Assert.False(tokens["Muse"]);
        Assert.True(tokens["Creator"]);

        foreach (var path in new[] { Programs, Check, Custom })
        {
            using var refused = await Post(app.Agent, path, path == Custom ? "{\"name\":\"Moon walk\"}" : Document);
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
            Assert.Contains("Allow creating programs", await Message(refused));
        }
        await Nothing(app);
        // Reading how to do it needs no more than reading.
        Assert.Equal(HttpStatusCode.OK, (await app.Agent.GetAsync(Guide)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await app.Agent.GetAsync(Match + "?name=Bench%20press")).StatusCode);
    }

    [Fact]
    public async Task The_permission_creates_and_nothing_else()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var creator = await Token(app, "Creator", canCreatePrograms: true);
        var created = await Json(await Post(creator, Programs, Document));
        var id = created.GetProperty("programId").GetGuid();

        (HttpMethod Method, string Path)[] others =
        [
            (HttpMethod.Post, "/api/programs/from-editor"), (HttpMethod.Put, $"/api/programs/{id}/plan"),
            (HttpMethod.Post, $"/api/programs/{id}/active"), (HttpMethod.Delete, $"/api/programs/{id}"),
            (HttpMethod.Post, "/api/templates"), (HttpMethod.Post, "/api/workouts"), (HttpMethod.Post, "/api/imports/external"),
            (HttpMethod.Delete, $"{Custom}/{Guid.NewGuid()}"), (HttpMethod.Post, "/api/personal-api-tokens"),
            (HttpMethod.Get, "/api/personal-api-tokens"), (HttpMethod.Put, Programs), (HttpMethod.Get, Programs), (HttpMethod.Post, Guide)
        ];
        foreach (var (method, path) in others)
        {
            using var request = new HttpRequestMessage(method, path) { Content = method == HttpMethod.Get ? null : new StringContent("{}", Encoding.UTF8, "application/json") };
            using var response = await creator.SendAsync(request);
            Assert.True(response.StatusCode == HttpStatusCode.Forbidden, $"{method} {path} returned {response.StatusCode}");
        }
        Assert.Equal(HttpStatusCode.OK, (await creator.GetAsync($"/api/programs/{id}")).StatusCode);
    }

    [Fact]
    public async Task An_open_app_learns_of_the_new_program_from_its_next_launch_read()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var creator = await Token(app, "Creator", canCreatePrograms: true);
        async Task<string> Version() => (await app.Browser.GetFromJsonAsync<JsonElement>("/api/bootstrap/launch")).GetProperty("resourceVersions").GetProperty("programs").ToString();
        var before = await Version();
        await Json(await Post(creator, Check, Document));
        Assert.Equal(before, await Version());
        await Json(await Post(creator, Programs, Document));
        Assert.NotEqual(before, await Version());
    }

    [Fact]
    public async Task A_signed_in_browser_uses_the_apps_own_screens()
    {
        using var app = await PersonalApiGatewayApp.Create();
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Browser.GetAsync(Guide)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await app.Browser.GetAsync(Match + "?name=Squat")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(app.Browser, Check, Document)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Post(app.Browser, Programs, Document)).StatusCode);
    }

    [Fact]
    public async Task A_check_saves_nothing_and_a_creation_lands_in_the_library()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var creator = await Token(app, "Creator", canCreatePrograms: true);
        var check = await Json(await Post(creator, Check, Document));
        Assert.True(check.GetProperty("ready").GetBoolean(), check.ToString());
        await Nothing(app);

        using var response = await Post(creator, Programs, Document);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var created = await Json(response);
        Assert.Equal("https://localhost/open/workouts", created.GetProperty("url").GetString());
        Assert.False(created.GetProperty("alreadyCreated").GetBoolean());
        Assert.True((await response.Content.ReadAsStringAsync()).Length < 4000);
        // The browser's own library read holds it, waiting rather than active.
        var library = (await app.Browser.GetFromJsonAsync<JsonElement>("/api/programs")).EnumerateArray().ToList();
        var program = Assert.Single(library);
        Assert.Equal(created.GetProperty("programId").GetGuid(), program.GetProperty("id").GetGuid());
        Assert.False(program.GetProperty("active").GetBoolean());
    }

    [Fact]
    public async Task A_refused_document_answers_422_and_a_check_of_it_answers_200()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var creator = await Token(app, "Creator", canCreatePrograms: true);
        var document = Document.Replace("Bench press", "Moon walk");
        using var refused = await Post(creator, Programs, document);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, refused.StatusCode);
        Assert.Equal("Moon walk", (await Json(refused)).GetProperty("unresolved")[0].GetProperty("name").GetString());
        var check = await Json(await Post(creator, Check, document));
        Assert.False(check.GetProperty("ready").GetBoolean());
        await Nothing(app);

        using var text = await creator.PostAsync(Programs, new StringContent(document, Encoding.UTF8, "text/plain"));
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, text.StatusCode);
    }

    [Fact]
    public async Task An_unknown_exercise_can_be_created_and_then_matches()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var creator = await Token(app, "Creator", canCreatePrograms: true);
        using var custom = await Post(creator, Custom, "{\"name\":\"Moon walk\",\"muscle\":\"Quads\",\"equipment\":\"Bodyweight\"}");
        Assert.True(custom.IsSuccessStatusCode, await custom.Content.ReadAsStringAsync());
        var match = (await Json(await creator.GetAsync(Match + "?name=Moon%20walk&name=Bench%20press"))).GetProperty("results");
        Assert.Equal(["linked", "linked"], match.EnumerateArray().Select(item => item.GetProperty("status").GetString()));
        using var created = await Post(creator, Programs, Document.Replace("Bench press", "Moon walk"));
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
    }

    [Theory]
    [InlineData("")]
    [InlineData("?name=")]
    public async Task Matching_needs_names(string query)
    {
        using var app = await PersonalApiGatewayApp.Create();
        Assert.Equal(HttpStatusCode.BadRequest, (await app.Agent.GetAsync(Match + query)).StatusCode);
        var many = "?" + string.Join("&", Enumerable.Range(0, 51).Select(index => $"name=Lift{index}"));
        Assert.Equal(HttpStatusCode.BadRequest, (await app.Agent.GetAsync(Match + many)).StatusCode);
    }

    [Fact]
    public async Task A_retry_with_the_same_request_id_creates_one_program()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var creator = await Token(app, "Creator", canCreatePrograms: true);
        var id = Guid.NewGuid().ToString();

        using var missing = await Post(creator, Programs, Document, requestId: null);
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);
        Assert.Contains("requestId", await Message(missing));

        var first = await Json(await Post(creator, Programs, Document, id));
        // A client that cannot send headers puts the same id in the document; spacing is not a difference.
        var inBody = ProgramDocumentFixture.With(Document, "requestId", id);
        using var replay = await Post(creator, Programs, inBody, requestId: null);
        Assert.Equal(HttpStatusCode.OK, replay.StatusCode);
        var second = await Json(replay);
        Assert.Equal(first.GetProperty("programId").GetGuid(), second.GetProperty("programId").GetGuid());
        Assert.True(second.GetProperty("alreadyCreated").GetBoolean());

        using var different = await Post(creator, Programs, Document.Replace("Hypertrophy", "Strength"), id);
        Assert.Equal(HttpStatusCode.Conflict, different.StatusCode);
        using var disagreeing = await Post(creator, Programs, inBody, Guid.NewGuid().ToString());
        Assert.Equal(HttpStatusCode.BadRequest, disagreeing.StatusCode);
        Assert.Single((await app.Browser.GetFromJsonAsync<JsonElement>("/api/programs")).EnumerateArray());

        using var deleted = await app.Browser.DeleteAsync("/api/programs/" + first.GetProperty("programId").GetGuid());
        Assert.True(deleted.IsSuccessStatusCode);
        using var gone = await Post(creator, Programs, Document, id);
        Assert.Equal(HttpStatusCode.Conflict, gone.StatusCode);
        Assert.Contains("deleted", await Message(gone));
    }

    [Fact]
    public async Task Creations_are_limited_apart_from_checks()
    {
        using var app = await PersonalApiGatewayApp.Create();
        using var creator = await Token(app, "Creator", canCreatePrograms: true);
        for (var index = 0; index < 10; index++)
            Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Post(creator, Programs, Document.Replace("Bench press", "Moon walk"))).StatusCode);
        using var limited = await Post(creator, Programs, Document);
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.True(limited.Headers.Contains("Retry-After"));
        Assert.Equal(HttpStatusCode.OK, (await Post(creator, Check, Document)).StatusCode);
    }

    private static async Task<HttpClient> Token(PersonalApiGatewayApp app, string name, bool canCreatePrograms)
    {
        using var created = await app.Browser.PostAsJsonAsync("/api/personal-api-tokens", new { name, expiresInDays = 30, canCreatePrograms });
        created.EnsureSuccessStatusCode();
        var body = await created.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(canCreatePrograms, body.GetProperty("canCreatePrograms").GetBoolean());
        var client = app.Factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", body.GetProperty("secret").GetString());
        return client;
    }

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, string body) => Post(client, path, body, Guid.NewGuid().ToString());

    private static async Task<HttpResponseMessage> Post(HttpClient client, string path, string body, string? requestId)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        if (requestId is not null) request.Headers.Add("Idempotency-Key", requestId);
        return await client.SendAsync(request);
    }

    private static async Task<JsonElement> Json(HttpResponseMessage response) => await response.Content.ReadFromJsonAsync<JsonElement>();

    private static async Task<string> Message(HttpResponseMessage response) => (await Json(response)).GetProperty("message").GetString()!;

    private static async Task Nothing(PersonalApiGatewayApp app)
    {
        using var scope = app.Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        Assert.Empty(await db.Programs.IgnoreQueryFilters().ToListAsync());
        Assert.Empty(await db.CustomExercises.IgnoreQueryFilters().ToListAsync());
    }
}
