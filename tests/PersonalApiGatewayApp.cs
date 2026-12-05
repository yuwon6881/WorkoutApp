using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using OpenIddict.Abstractions;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Workout.Api.Services.AI;
using Workout.Api.Services.AI.Tools;

namespace Workout.Tests;

/// A running API with one signed-in browser, one personal-token agent and a little seeded training,
/// shared by the tool gateway and token boundary tests.
public sealed class PersonalApiGatewayApp : IDisposable
{
    private const string Issuer = "https://fitness-account.test/";
    private PersonalApiGatewayApp(WebApplicationFactory<Program> factory)
    {
        Factory = factory;
        Browser = factory.CreateClient();
        Agent = factory.CreateClient();
    }

    public WebApplicationFactory<Program> Factory { get; }
    public HttpClient Browser { get; }
    public HttpClient Agent { get; }
    public Guid UserId { get; private set; }
    public Guid WorkoutId { get; private set; }

    public static async Task<PersonalApiGatewayApp> Create(string unit = "kg", bool trackRir = true)
    {
        var path = Path.Combine(Path.GetTempPath(), $"personal-gateway-{Guid.NewGuid():N}.db");
        var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Database:SqlitePath"] = path,
                ["PublicOrigin"] = "https://localhost"
            }));
            // The session and personal-token paths have no live identity provider in these tests.
            builder.ConfigureTestServices(services => services.AddOpenIddict().AddValidation(validation =>
                validation.SetIssuer(new Uri(Issuer)).SetConfiguration(new OpenIddictConfiguration { Issuer = new Uri(Issuer) })));
        });
        var app = new PersonalApiGatewayApp(factory);
        app.DatabasePath = path;
        await app.Seed(unit, trackRir);
        return app;
    }

    private string DatabasePath { get; set; } = "";

    private async Task Seed(string unit, bool trackRir)
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        var cookie = Guid.NewGuid().ToString("N");
        var user = new AppUser { Id = Guid.NewGuid(), DisplayName = "alice", IdentitySubject = Guid.NewGuid().ToString(), Unit = unit, TrackRir = trackRir };
        db.Users.Add(user);
        db.Sessions.Add(new AuthSession { UserId = user.Id, Hash = AuthService.Hash(cookie), Expires = DateTime.UtcNow.AddDays(1) });
        await db.SaveChangesAsync();
        UserId = user.Id;
        await CatalogSeed.Apply(db, [new SeedExercise("bench", "Bench press", "Chest", "Barbell", null, 2.5)], false, default);
        db.CurrentUser = user.Id;
        var workout = new WorkoutSession
        {
            UserId = user.Id, Name = "Push day", Active = false,
            StartedAt = new DateTime(2026, 9, 29, 15, 30, 0, DateTimeKind.Utc),
            FinishedAt = new DateTime(2026, 9, 29, 16, 30, 0, DateTimeKind.Utc)
        };
        var exercise = new SessionExercise { UserId = user.Id, SessionId = workout.Id, NameSnapshot = "Bench press" };
        db.Workouts.Add(workout);
        db.SessionExercises.Add(exercise);
        db.Sets.Add(new CompletedSet
        {
            UserId = user.Id, SessionExerciseId = exercise.Id, Done = true, WeightKg = 100, Reps = 5, Rir = "2", Rpe = 8
        });
        await db.SaveChangesAsync();
        WorkoutId = workout.Id;

        Browser.DefaultRequestHeaders.Add("Origin", "https://localhost");
        Browser.DefaultRequestHeaders.Add("X-Workout-Request", "1");
        Browser.DefaultRequestHeaders.Add("Cookie", $"{AuthService.Cookie}={cookie}");
        using var created = await Browser.PostAsJsonAsync("/api/personal-api-tokens", new { name = "Muse", expiresInDays = 30 });
        created.EnsureSuccessStatusCode();
        var secret = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("secret").GetString()!;
        // The agent sends neither an Origin nor the app's request header, as an external client would.
        Agent.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", secret);
    }

    public Task<HttpResponseMessage> Run(string name, string? zone = "UTC", string? body = null, HttpClient? client = null)
        => (client ?? Agent).PostAsync(
            $"/api/personal-api/tools/{name}" + (zone is null ? "" : "?timeZone=" + Uri.EscapeDataString(zone)),
            new StringContent(body ?? "", Encoding.UTF8, "application/json"));

    /// The same tool called in-process with the context the gateway promises.
    public async Task<JsonNode> Direct(string name, string arguments, string zone = "UTC", bool trackRir = true)
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        db.CurrentUser = UserId;
        var unit = db.Users.Single(x => x.Id == UserId).Unit;
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, TimeZoneInfo.FindSystemTimeZoneById(zone)));
        var context = new AiToolContext(unit, today, new AiTurnBudget(1, 100_000, 100_000), zone, trackRir);
        var result = await scope.ServiceProvider.GetRequiredService<AiToolExecutor>()
            .ExecuteAsync(new AiFunctionCall("direct", name, arguments), context, default);
        return JsonNode.Parse(result.Output)!;
    }

    public void Dispose()
    {
        Browser.Dispose();
        Agent.Dispose();
        Factory.Dispose();
        using var connection = new Microsoft.Data.Sqlite.SqliteConnection("Data Source=" + DatabasePath);
        Microsoft.Data.Sqlite.SqliteConnection.ClearPool(connection);
        try { File.Delete(DatabasePath); } catch (IOException) { }
    }
}
