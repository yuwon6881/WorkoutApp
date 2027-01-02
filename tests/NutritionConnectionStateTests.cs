using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class NutritionConnectionStateTests
{
    private const string ContextUrl = "https://nutrition.test/api/integrations/v1/training-context";

    [Fact]
    public async Task Failed_data_refresh_keeps_a_centrally_confirmed_connection_connected_with_a_warning()
    {
        var central = new DelayedHandler(_ => JsonResponse("{\"status\":\"active\",\"generation\":4}"));
        var tempDb = Path.Combine(Path.GetTempPath(), $"workout-test-{Guid.NewGuid():N}.db");
        try
        {
            using var factory = new TestAppFactory(tempDb, central);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            await db.Database.EnsureCreatedAsync();
            var user = new AppUser { Id = Guid.NewGuid(), DisplayName = "Alice", IdentitySubject = "sub_test" };
            db.Users.Add(user);
            var token = Guid.NewGuid().ToString("N");
            db.Sessions.Add(new AuthSession { Hash = AuthService.Hash(token), UserId = user.Id, Expires = DateTime.UtcNow.AddDays(1) });
            await db.SaveChangesAsync();
            db.CurrentUser = user.Id;
            db.IntegrationGrants.Add(ActiveGrant(user.Id, 4));
            db.NutritionContexts.Add(new NutritionContextCache
            {
                UserId = user.Id,
                LastSuccessAt = DateTime.UtcNow.AddHours(-2),
                LastErrorAt = DateTime.UtcNow.AddMinutes(-1),
                LastError = "Nutrition data could not be refreshed right now."
            });
            await db.SaveChangesAsync();
            var client = factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
            client.DefaultRequestHeaders.Add("Cookie", $"{AuthService.Cookie}={token}");

            using var response = await client.GetAsync("/api/integrations/connected");

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var row = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement[0];
            Assert.Equal("connected", row.GetProperty("connectionState").GetString());
            Assert.True(row.GetProperty("syncWarning").GetBoolean());
        }
        finally
        {
            try { File.Delete(tempDb); } catch { }
        }
    }

    [Fact]
    public async Task Workout_starts_while_the_preview_is_still_waiting_for_a_nutrition_token()
    {
        using var central = new BlockedTokenExchange();
        var tempDb = Path.Combine(Path.GetTempPath(), $"workout-test-{Guid.NewGuid():N}.db");
        try
        {
            using var factory = new TestAppFactory(tempDb, central);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            await db.Database.EnsureCreatedAsync();
            var user = new AppUser { Id = Guid.NewGuid(), DisplayName = "Alice", IdentitySubject = "sub_test" };
            var token = Guid.NewGuid().ToString("N");
            db.Users.Add(user);
            db.Sessions.Add(new AuthSession { Hash = AuthService.Hash(token), UserId = user.Id, Expires = DateTime.UtcNow.AddDays(1) });
            db.CurrentUser = user.Id;
            db.IntegrationGrants.Add(ActiveGrant(user.Id, 4));
            await db.SaveChangesAsync();

            using var client = factory.CreateClient();
            client.DefaultRequestHeaders.Add("Cookie", $"{AuthService.Cookie}={token}");
            client.DefaultRequestHeaders.Add("Origin", "https://localhost");
            client.DefaultRequestHeaders.Add("X-Workout-Request", "1");

            var warm = client.PostAsync("/api/integrations/warm", null);
            try
            {
                await central.Entered.Task.WaitAsync(TimeSpan.FromSeconds(5));

                using var start = await client.PostAsJsonAsync("/api/workouts", new { name = "First workout" });

                Assert.Equal(HttpStatusCode.OK, start.StatusCode);
                Assert.False(warm.IsCompleted);
                var session = await start.Content.ReadFromJsonAsync<SessionView>();
                Assert.NotNull(session);
                Assert.True(session.Active);
                Assert.Null(session.NutritionContext);
            }
            finally
            {
                central.Release.TrySetResult();
                using var response = await warm;
            }
        }
        finally
        {
            try { File.Delete(tempDb); } catch { }
        }
    }

    [Fact]
    public async Task A_glance_at_the_next_workout_takes_the_saved_goal_and_never_wakes_Nutrition()
    {
        await using var harness = await Harness.Create(new() { ["Integrations:NutritionTrainingContextUrl"] = ContextUrl });
        var user = await harness.SignIn();
        harness.Db.IntegrationGrants.Add(ActiveGrant(user.Id, 2));
        harness.Db.NutritionContexts.Add(new NutritionContextCache
        {
            UserId = user.Id,
            ContextJson = Json.Write(LosingContext(user.IdentitySubject, DateTime.UtcNow.AddDays(-1))),
            LastSuccessAt = DateTime.UtcNow.AddDays(-1)
        });
        await harness.Db.SaveChangesAsync();
        var nutrition = new DelayedHandler(_ => throw new InvalidOperationException("A glance must not call Nutrition."));
        var service = new NutritionContextService(harness.Db, new SingleClientFactory(nutrition), harness.Config);

        var glance = await service.Get(CancellationToken.None, savedOnly: true);

        Assert.Equal(0, nutrition.Calls);
        Assert.NotNull(glance.Context);
        Assert.True(string.IsNullOrEmpty(glance.Error));
        // Opening the preview or starting still asks, since the saved goal is a day old.
        await service.Get(CancellationToken.None);
        Assert.Equal(1, nutrition.Calls);
    }

    [Fact]
    public async Task Inactive_connection_does_not_let_a_fresh_cached_goal_steer_progression()
    {
        await using var harness = await Harness.Create(new() { ["Integrations:NutritionTrainingContextUrl"] = ContextUrl });
        var user = await harness.SignIn();
        var grant = ActiveGrant(user.Id, 2);
        grant.Status = "reconnect_required";
        harness.Db.IntegrationGrants.Add(grant);
        harness.Db.NutritionContexts.Add(new NutritionContextCache
        {
            UserId = user.Id,
            ContextJson = Json.Write(LosingContext(user.IdentitySubject, DateTime.UtcNow)),
            LastSuccessAt = DateTime.UtcNow.AddHours(-1)
        });
        await harness.Db.SaveChangesAsync();
        var nutrition = new DelayedHandler(_ => throw new InvalidOperationException("An inactive connection must not call Nutrition."));
        var service = new NutritionContextService(harness.Db, new SingleClientFactory(nutrition), harness.Config);

        var result = await service.Get(CancellationToken.None);

        Assert.Equal(ProgressionModes.Normal, result.Mode);
        Assert.Null(result.Context);
        Assert.Equal(0, nutrition.Calls);
    }

    [Fact]
    public async Task Fresh_cache_skips_the_nutrition_call()
    {
        await AssertCacheRead(cacheAgeHours: 1, expectedCalls: 0);
    }

    [Fact]
    public async Task Stale_cache_reads_live()
    {
        await AssertCacheRead(cacheAgeHours: 8, expectedCalls: 1);
    }

    [Fact]
    public async Task Explicit_refresh_bypasses_freshness()
    {
        await AssertCacheRead(cacheAgeHours: 1, expectedCalls: 1, forceLive: true);
    }

    [Theory]
    [InlineData(8, true, ProgressionModes.Preservation)]
    [InlineData(169, false, ProgressionModes.Normal)]
    public async Task Stale_cache_falls_back_after_the_live_read_deadline(double cacheAgeHours, bool confirmed, string expectedMode)
    {
        await using var harness = await Harness.Create(new() { ["Integrations:NutritionTrainingContextUrl"] = ContextUrl });
        var user = await harness.SignIn();
        var successAt = DateTime.UtcNow.AddHours(-cacheAgeHours);
        harness.Db.IntegrationGrants.Add(ActiveGrant(user.Id, 2));
        harness.Db.NutritionContexts.Add(new NutritionContextCache
        {
            UserId = user.Id,
            ContextJson = Json.Write(LosingContext(user.IdentitySubject, successAt)),
            LastSuccessAt = successAt
        });
        await harness.Db.SaveChangesAsync();
        var nutrition = new DelayedHandler(_ => throw new InvalidOperationException("The read should time out."), TimeSpan.FromSeconds(10));
        var service = new NutritionContextService(harness.Db, new SingleClientFactory(nutrition), harness.Config);

        var result = await service.Get(CancellationToken.None, TimeSpan.FromMilliseconds(30));

        Assert.Equal(expectedMode, result.Mode);
        Assert.Equal(confirmed, result.Confirmed);
        Assert.True(result.Cached);
        Assert.NotNull(result.Error);
        Assert.Equal(1, nutrition.Calls);
    }

    [Theory]
    [InlineData("0", 1, 1)]
    [InlineData("-1", 1, 1)]
    [InlineData("2", 3, 1)]
    [InlineData("12", 8, 0)]
    [InlineData("200", 169, 1)]
    public async Task Configured_freshness_window_is_respected(string freshHours, double cacheAgeHours, int expectedCalls)
    {
        await AssertCacheRead(cacheAgeHours, expectedCalls, freshHours: freshHours);
    }

    // 403 (connection no longer valid) and 409 (no confirmed goal) are Nutrition's answer, not an
    // outage: the cached cut must stop steering progression now, and on later reads too.
    [Theory]
    [InlineData(System.Net.HttpStatusCode.Forbidden)]
    [InlineData(System.Net.HttpStatusCode.Conflict)]
    public async Task A_rejected_read_never_falls_back_to_the_cached_goal(System.Net.HttpStatusCode status)
    {
        await using var harness = await Harness.Create(new() { ["Integrations:NutritionTrainingContextUrl"] = ContextUrl });
        var user = await harness.SignIn();
        var successAt = DateTime.UtcNow.AddHours(-8);
        harness.Db.IntegrationGrants.Add(ActiveGrant(user.Id, 2));
        harness.Db.NutritionContexts.Add(new NutritionContextCache
        {
            UserId = user.Id,
            ContextJson = Json.Write(LosingContext(user.IdentitySubject, successAt)),
            LastSuccessAt = successAt
        });
        await harness.Db.SaveChangesAsync();
        var nutrition = new DelayedHandler(_ => new HttpResponseMessage(status));
        var service = new NutritionContextService(harness.Db, new SingleClientFactory(nutrition), harness.Config);

        var rejected = await service.Get(CancellationToken.None);
        Assert.Equal(ProgressionModes.Normal, rejected.Mode);
        Assert.Null(rejected.Context);
        Assert.False(rejected.Confirmed);
        Assert.NotNull(rejected.Error);

        var outage = new NutritionContextService(harness.Db,
            new SingleClientFactory(new DelayedHandler(_ => new HttpResponseMessage(System.Net.HttpStatusCode.ServiceUnavailable))), harness.Config);
        var later = await outage.Get(CancellationToken.None);
        Assert.Equal(ProgressionModes.Normal, later.Mode);
        Assert.False(later.Confirmed);
    }

    private static async Task AssertCacheRead(double cacheAgeHours, int expectedCalls, bool forceLive = false, string? freshHours = null)
    {
        await using var harness = await Harness.Create(new()
        {
            ["Integrations:NutritionTrainingContextUrl"] = ContextUrl,
            ["Integrations:NutritionContextFreshHours"] = freshHours
        });
        var user = await harness.SignIn();
        var successAt = DateTime.UtcNow.AddHours(-cacheAgeHours);
        var context = LosingContext(user.IdentitySubject, successAt);
        harness.Db.IntegrationGrants.Add(ActiveGrant(user.Id, 2));
        harness.Db.NutritionContexts.Add(new NutritionContextCache
        {
            UserId = user.Id,
            ContextJson = Json.Write(context),
            LastSuccessAt = successAt
        });
        await harness.Db.SaveChangesAsync();
        var nutrition = new DelayedHandler(_ => JsonResponse(Json.Write(context)));
        var service = new NutritionContextService(harness.Db, new SingleClientFactory(nutrition), harness.Config);

        var result = await service.Get(CancellationToken.None, forceLive: forceLive);

        Assert.Equal(ProgressionModes.Preservation, result.Mode);
        Assert.Equal(expectedCalls == 0, result.Cached);
        Assert.True(result.Confirmed);
        Assert.Equal(expectedCalls, nutrition.Calls);
    }

    [Fact]
    public async Task Explicit_refresh_waits_out_a_cold_start_that_workout_start_does_not()
    {
        await using var harness = await Harness.Create(new() { ["Integrations:NutritionTrainingContextUrl"] = ContextUrl });
        var user = await harness.SignIn();
        harness.Db.IntegrationGrants.Add(ActiveGrant(user.Id, 2));
        await harness.Db.SaveChangesAsync();
        var body = Json.Write(LosingContext(user.IdentitySubject, DateTime.UtcNow));
        var nutrition = new DelayedHandler(_ => JsonResponse(body), TimeSpan.FromMilliseconds(2300));
        var service = new NutritionContextService(harness.Db, new SingleClientFactory(nutrition), harness.Config);

        var result = await service.Get(CancellationToken.None, NutritionContextService.RefreshDeadline, forceLive: true);

        Assert.Null(result.Error);
        Assert.False(result.Cached);
        Assert.True(NutritionContextService.StartDeadline < TimeSpan.FromMilliseconds(2300));
    }

    [Fact]
    public async Task A_preview_warm_up_outlasts_cold_peers_so_start_reads_a_fresh_context()
    {
        // Cold Fitness Account and Nutrition took longer than Start's bound, so Start never reached
        // Nutrition and the cache aged past seven days, losing the bodyweight reference. The warm-up
        // waits them out and Start then reuses its result without a live read.
        await using var harness = await Harness.Create(new() { ["Integrations:NutritionTrainingContextUrl"] = ContextUrl });
        var user = await harness.SignIn();
        harness.Db.IntegrationGrants.Add(ActiveGrant(user.Id, 2));
        await harness.Db.SaveChangesAsync();
        var body = Json.Write(LosingContext(user.IdentitySubject, DateTime.UtcNow));
        var nutrition = new DelayedHandler(_ => JsonResponse(body), NutritionContextService.StartDeadline + TimeSpan.FromMilliseconds(300));
        var service = new NutritionContextService(harness.Db, new SingleClientFactory(nutrition), harness.Config);

        var warmed = await service.Get(CancellationToken.None, NutritionContextService.WarmDeadline);
        var start = await service.Get(CancellationToken.None);

        Assert.Null(warmed.Error);
        Assert.True(start.Confirmed);
        Assert.Equal(79, start.Context?.TrendWeightKg);
        Assert.Equal(1, nutrition.Calls);
    }

    private static NutritionTrainingContext LosingContext(string subject, DateTime retrievedAt)
        => new(subject, 3, "UTC", "lose", false, .8, null, null, 80, null, 79, null, retrievedAt, true);

    private static IntegrationGrant ActiveGrant(Guid userId, long generation)
        => new()
        {
            UserId = userId,
            Peer = "nutrition",
            Status = "active",
            CentralConnectionId = Guid.NewGuid(),
            CentralConnectionGeneration = generation,
            ScopesJson = "[\"nutrition.training_context.read\"]"
        };

    private static HttpResponseMessage JsonResponse(string body)
        => new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private sealed class TestAppFactory(string dbPath, HttpMessageHandler central) : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Development");
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Database:SqlitePath"] = dbPath,
                ["PublicOrigin"] = "https://localhost",
                ["Integrations:NutritionTrainingContextUrl"] = ContextUrl,
                ["Identity:Authority"] = "https://fitness-account.example.invalid",
                ["Identity:ClientId"] = "workout-api",
                ["Identity:ClientSecret"] = "secret"
            }));
            builder.ConfigureTestServices(services =>
                services.AddSingleton<IHttpClientFactory>(new SingleClientFactory(central)));
        }
    }

    private sealed class SingleClientFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private sealed class BlockedTokenExchange : HttpMessageHandler
    {
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Assert.Equal("/connect/token", request.RequestUri?.AbsolutePath);
            Entered.TrySetResult();
            await Release.Task.WaitAsync(ct);
            return JsonResponse("{}");
        }
    }

    private sealed class DelayedHandler(Func<HttpRequestMessage, HttpResponseMessage> respond, TimeSpan delay = default) : HttpMessageHandler
    {
        private int calls;
        public int Calls => calls;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Interlocked.Increment(ref calls);
            if (delay > TimeSpan.Zero) await Task.Delay(delay, ct);
            return respond(request);
        }
    }
}
