using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class WatchActiveConditionalTests : IAsyncDisposable
{
    private readonly string dbPath;
    private readonly WebApplicationFactory<Program> factory;
    private readonly HttpClient client;

    public WatchActiveConditionalTests()
    {
        dbPath = Path.Combine(Path.GetTempPath(), $"watch_conditional_{Guid.NewGuid():N}.db");
        factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("Database:SqlitePath", dbPath);
        });
        client = factory.CreateClient();
    }

    [Fact]
    public async Task With_no_active_workout_returns_200_with_etag_then_304()
    {
        var (user, token) = await CreateUserAndPairedDeviceToken("user_no_active");
        using var clientForUser = CreateWatchClient(token);

        // First GET with no active workout returns 200 with ETag
        var firstRes = await clientForUser.GetAsync("/api/watch/active");
        Assert.Equal(HttpStatusCode.OK, firstRes.StatusCode);
        var etag = firstRes.Headers.ETag?.ToString();
        Assert.NotNull(etag);
        Assert.NotEmpty(etag);

        // Repeating with If-None-Match returns 304 with empty body
        using var repeatReq = new HttpRequestMessage(HttpMethod.Get, "/api/watch/active");
        repeatReq.Headers.TryAddWithoutValidation("If-None-Match", etag);
        var repeatRes = await clientForUser.SendAsync(repeatReq);
        Assert.Equal(HttpStatusCode.NotModified, repeatRes.StatusCode);
        Assert.Equal(etag, repeatRes.Headers.ETag?.ToString());
        var body = await repeatRes.Content.ReadAsStringAsync();
        Assert.Empty(body);
    }

    [Fact]
    public async Task Active_workout_first_get_returns_200_with_etag_and_repeating_returns_304()
    {
        var (user, token) = await CreateUserAndPairedDeviceToken("user_active_repeat");
        using var clientForUser = CreateWatchClient(token);

        await StartWorkoutWithSet(user.Id);

        // First GET returns 200 with ETag
        var firstRes = await clientForUser.GetAsync("/api/watch/active");
        Assert.Equal(HttpStatusCode.OK, firstRes.StatusCode);
        var etag = firstRes.Headers.ETag?.ToString();
        Assert.NotNull(etag);

        // Repeating with If-None-Match returns 304 with empty body
        using var repeatReq = new HttpRequestMessage(HttpMethod.Get, "/api/watch/active");
        repeatReq.Headers.TryAddWithoutValidation("If-None-Match", etag);
        var repeatRes = await clientForUser.SendAsync(repeatReq);
        Assert.Equal(HttpStatusCode.NotModified, repeatRes.StatusCode);
        Assert.Equal(etag, repeatRes.Headers.ETag?.ToString());
        var body = await repeatRes.Content.ReadAsStringAsync();
        Assert.Empty(body);
    }

    [Fact]
    public async Task Set_patch_on_active_workout_returns_200_and_new_etag()
    {
        var (user, token) = await CreateUserAndPairedDeviceToken("user_patch");
        using var clientForUser = CreateWatchClient(token);

        var (workoutId, setId, revision) = await StartWorkoutWithSet(user.Id);

        // Get initial ETag
        var firstRes = await clientForUser.GetAsync("/api/watch/active");
        Assert.Equal(HttpStatusCode.OK, firstRes.StatusCode);
        var initialEtag = firstRes.Headers.ETag?.ToString();
        Assert.NotNull(initialEtag);

        // Patch the set via watch endpoint
        using var patchReq = new HttpRequestMessage(HttpMethod.Patch, $"/api/watch/workouts/{workoutId}/sets/{setId}")
        {
            Content = new StringContent(
                $$"""{"revision":{{revision}},"mutationId":"{{Guid.NewGuid()}}","weightKg":65,"reps":8,"done":true}""",
                Encoding.UTF8, "application/json")
        };
        var patchRes = await clientForUser.SendAsync(patchReq);
        Assert.Equal(HttpStatusCode.OK, patchRes.StatusCode);

        // Requesting with the old tag returns 200 and a new ETag
        using var checkReq = new HttpRequestMessage(HttpMethod.Get, "/api/watch/active");
        checkReq.Headers.TryAddWithoutValidation("If-None-Match", initialEtag);
        var checkRes = await clientForUser.SendAsync(checkReq);
        Assert.Equal(HttpStatusCode.OK, checkRes.StatusCode);
        var newEtag = checkRes.Headers.ETag?.ToString();
        Assert.NotNull(newEtag);
        Assert.NotEqual(initialEtag, newEtag);
    }

    [Fact]
    public async Task Preference_change_returns_200_with_new_etag()
    {
        var (user, token) = await CreateUserAndPairedDeviceToken("user_pref");
        using var clientForUser = CreateWatchClient(token);

        await StartWorkoutWithSet(user.Id);

        // Get initial ETag
        var firstRes = await clientForUser.GetAsync("/api/watch/active");
        Assert.Equal(HttpStatusCode.OK, firstRes.StatusCode);
        var initialEtag = firstRes.Headers.ETag?.ToString();
        Assert.NotNull(initialEtag);

        // Verify 304 before preference change
        using var repeatReq = new HttpRequestMessage(HttpMethod.Get, "/api/watch/active");
        repeatReq.Headers.TryAddWithoutValidation("If-None-Match", initialEtag);
        var repeatRes = await clientForUser.SendAsync(repeatReq);
        Assert.Equal(HttpStatusCode.NotModified, repeatRes.StatusCode);

        // Update user preference (unit from kg to lb)
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            db.CurrentUser = user.Id;
            var userRow = await db.Users.SingleAsync(u => u.Id == user.Id);
            userRow.Unit = "lb";
            await db.SaveChangesAsync();
        }

        // Requesting with initial ETag now returns 200 and new ETag
        using var checkReq = new HttpRequestMessage(HttpMethod.Get, "/api/watch/active");
        checkReq.Headers.TryAddWithoutValidation("If-None-Match", initialEtag);
        var checkRes = await clientForUser.SendAsync(checkReq);
        Assert.Equal(HttpStatusCode.OK, checkRes.StatusCode);
        var newEtag = checkRes.Headers.ETag?.ToString();
        Assert.NotNull(newEtag);
        Assert.NotEqual(initialEtag, newEtag);
    }

    [Fact]
    public async Task Rest_deadline_elapsed_returns_200_with_new_etag()
    {
        var (user, token) = await CreateUserAndPairedDeviceToken("user_rest");
        using var clientForUser = CreateWatchClient(token);

        var (workoutId, _, _) = await StartWorkoutWithSet(user.Id);

        // Start a running rest with a future deadline
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            db.CurrentUser = user.Id;
            var session = await db.Workouts.SingleAsync(w => w.Id == workoutId);
            session.RestStatus = WorkoutRestStatus.Running;
            session.RestDeadlineUtc = DateTime.UtcNow.AddMinutes(5);
            await db.SaveChangesAsync();
        }

        var runningRes = await clientForUser.GetAsync("/api/watch/active");
        Assert.Equal(HttpStatusCode.OK, runningRes.StatusCode);
        var runningEtag = runningRes.Headers.ETag?.ToString();
        Assert.NotNull(runningEtag);

        // Transition the deadline to the past without modifying any other field
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            db.CurrentUser = user.Id;
            var session = await db.Workouts.SingleAsync(w => w.Id == workoutId);
            session.RestDeadlineUtc = DateTime.UtcNow.AddSeconds(-5);
            await db.SaveChangesAsync();
        }

        // Tag now computes restElapsed = 1, so the previous tag returns 200 with new ETag
        using var elapsedReq = new HttpRequestMessage(HttpMethod.Get, "/api/watch/active");
        elapsedReq.Headers.TryAddWithoutValidation("If-None-Match", runningEtag);
        var elapsedRes = await clientForUser.SendAsync(elapsedReq);
        Assert.Equal(HttpStatusCode.OK, elapsedRes.StatusCode);
        var elapsedEtag = elapsedRes.Headers.ETag?.ToString();
        Assert.NotNull(elapsedEtag);
        Assert.NotEqual(runningEtag, elapsedEtag);
    }

    [Fact]
    public async Task Paired_watch_can_change_the_rest_of_the_active_workout()
    {
        var (user, token) = await CreateUserAndPairedDeviceToken("user_watch_rest");
        using var clientForUser = CreateWatchClient(token);

        var (workoutId, _, revision) = await StartWorkoutWithSet(user.Id);

        using var restReq = new HttpRequestMessage(HttpMethod.Post, $"/api/watch/workouts/{workoutId}/rest")
        {
            Content = new StringContent(
                $$"""{"revision":{{revision}},"mutationId":"{{Guid.NewGuid()}}","action":"start","seconds":60,"generation":"watch-rest-1","originDeviceId":"watch"}""",
                Encoding.UTF8, "application/json")
        };
        var restRes = await clientForUser.SendAsync(restReq);
        Assert.Equal(HttpStatusCode.OK, restRes.StatusCode);

        using var body = JsonDocument.Parse(await restRes.Content.ReadAsStringAsync());
        var rest = body.RootElement.GetProperty("rest");
        Assert.Equal("running", rest.GetProperty("status").GetString());
        Assert.Equal("watch-rest-1", rest.GetProperty("generation").GetString());
        Assert.Equal("watch", rest.GetProperty("originDeviceId").GetString());
    }

    [Fact]
    public async Task A_waiting_watch_hears_a_rest_the_moment_it_is_saved()
    {
        var (user, token) = await CreateUserAndPairedDeviceToken("user_watch_wait");
        using var clientForUser = CreateWatchClient(token);
        var (workoutId, _, revision) = await StartWorkoutWithSet(user.Id);

        var waiting = clientForUser.GetAsync($"/api/watch/active/version?sessionId={workoutId}&sinceRevision={revision}&wait=15");
        await Task.Delay(400);
        Assert.False(waiting.IsCompleted);

        // The wait must not hold up the change it is waiting for.
        using var rest = new StringContent(
            $$"""{"revision":{{revision}},"mutationId":"{{Guid.NewGuid()}}","action":"start","seconds":60,"generation":"rest-1","originDeviceId":"phone"}""",
            Encoding.UTF8, "application/json");
        var restRes = await clientForUser.PostAsync($"/api/watch/workouts/{workoutId}/rest", rest);
        Assert.Equal(HttpStatusCode.OK, restRes.StatusCode);

        using var answer = await waiting.WaitAsync(TimeSpan.FromSeconds(30));
        Assert.Equal(HttpStatusCode.OK, answer.StatusCode);
        using var body = JsonDocument.Parse(await answer.Content.ReadAsStringAsync());
        Assert.Equal(workoutId, body.RootElement.GetProperty("id").GetGuid());
        Assert.True(body.RootElement.GetProperty("revision").GetInt32() > revision);
    }

    [Fact]
    public async Task A_waiting_request_is_told_of_a_change_without_looking_again_itself()
    {
        var (user, _) = await CreateUserAndPairedDeviceToken("user_watch_told");
        var (workoutId, setId, revision) = await StartWorkoutWithSet(user.Id);
        await using var waiter = factory.Services.CreateAsyncScope();
        await using var writer = factory.Services.CreateAsyncScope();
        foreach (var scope in new[] { waiter, writer }) scope.ServiceProvider.GetRequiredService<AppDb>().CurrentUser = user.Id;

        // Its own next look is an hour away, so only the signal can answer it.
        var hour = TimeSpan.FromHours(1);
        var waiting = waiter.ServiceProvider.GetRequiredService<WorkoutService>()
            .ActiveVersionAfter(workoutId, revision, hour, default, default, recheckEvery: hour);
        using var log = JsonDocument.Parse($$"""{"revision":{{revision}},"mutationId":"{{Guid.NewGuid()}}","weightKg":60,"reps":8,"done":true}""");
        var logged = await writer.ServiceProvider.GetRequiredService<WorkoutService>().PatchSet(workoutId, setId, log.RootElement.Clone(), default);

        Assert.Equal(logged.Revision, (await waiting.WaitAsync(TimeSpan.FromSeconds(30))).Revision);
    }

    [Fact]
    public async Task A_watch_hears_that_its_workout_closed_without_reading_it()
    {
        var (user, token) = await CreateUserAndPairedDeviceToken("user_watch_closed");
        using var clientForUser = CreateWatchClient(token);
        var (workoutId, setId, revision) = await StartWorkoutWithSet(user.Id);
        using var log = JsonDocument.Parse($$"""{"revision":{{revision}},"mutationId":"{{Guid.NewGuid()}}","weightKg":60,"reps":8,"done":true}""");
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            scope.ServiceProvider.GetRequiredService<AppDb>().CurrentUser = user.Id;
            var workouts = scope.ServiceProvider.GetRequiredService<WorkoutService>();
            var logged = await workouts.PatchSet(workoutId, setId, log.RootElement.Clone(), default);
            await workouts.Finish(workoutId, logged.Revision, default);
            // The phone's own route still hands over the finished workout.
            Assert.NotNull((await workouts.ActiveVersion(default, workoutId, revision)).Session);
        }

        foreach (var wait in new[] { 0, 15 })
        {
            using var body = JsonDocument.Parse(await clientForUser.GetStringAsync(
                $"/api/watch/active/version?sessionId={workoutId}&sinceRevision={revision}&wait={wait}"));
            Assert.Equal(JsonValueKind.Null, body.RootElement.GetProperty("id").ValueKind);
            Assert.Equal(JsonValueKind.Null, body.RootElement.GetProperty("session").ValueKind);
        }
    }

    [Fact]
    public async Task The_settings_tag_moves_with_a_setting_and_not_with_a_set()
    {
        var (user, token) = await CreateUserAndPairedDeviceToken("user_watch_settings");
        using var clientForUser = CreateWatchClient(token);
        var (workoutId, setId, revision) = await StartWorkoutWithSet(user.Id);

        async Task<string> Read(string path)
        {
            using var body = JsonDocument.Parse(await clientForUser.GetStringAsync(path));
            return body.RootElement.GetProperty("settings").GetString()!;
        }
        var first = await Read("/api/watch/active");
        using var patch = new StringContent(
            $$"""{"revision":{{revision}},"mutationId":"{{Guid.NewGuid()}}","weightKg":65,"reps":8,"done":true}""", Encoding.UTF8, "application/json");
        (await clientForUser.PatchAsync($"/api/watch/workouts/{workoutId}/sets/{setId}", patch)).EnsureSuccessStatusCode();
        Assert.Equal(first, await Read("/api/watch/active/version"));

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            db.CurrentUser = user.Id;
            (await db.Users.SingleAsync(u => u.Id == user.Id)).TrackRir = false;
            await db.SaveChangesAsync();
        }
        Assert.NotEqual(first, await Read("/api/watch/active/version"));
        Assert.Equal(await Read("/api/watch/active"), await Read("/api/watch/active/version"));
    }

    [Fact]
    public async Task Watch_focus_post_with_device_token_moves_the_open_workout_focus()
    {
        var (user, token) = await CreateUserAndPairedDeviceToken("user_watch_focus");
        using var clientForUser = CreateWatchClient(token);
        var (workoutId, _, _) = await StartWorkoutWithSet(user.Id);
        Guid exerciseId;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            db.CurrentUser = user.Id;
            exerciseId = (await db.SessionExercises.SingleAsync(e => e.SessionId == workoutId)).Id;
        }

        using var focus = new StringContent($$"""{"exerciseId":"{{exerciseId}}"}""", Encoding.UTF8, "application/json");
        var res = await clientForUser.PostAsync($"/api/watch/workouts/{workoutId}/focus", focus);

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        using var body = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
        Assert.Equal(exerciseId, body.RootElement.GetProperty("activeExerciseId").GetGuid());
    }

    private HttpClient CreateWatchClient(string token)
    {
        var watchClient = factory.CreateClient();
        watchClient.DefaultRequestHeaders.Add(WatchAuthentication.DeviceTokenHeader, token);
        return watchClient;
    }

    private async Task<(AppUser User, string DeviceToken)> CreateUserAndPairedDeviceToken(string username)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        var pairings = scope.ServiceProvider.GetRequiredService<WatchPairingService>();

        var user = new AppUser
        {
            Id = Guid.NewGuid(),
            DisplayName = username,
            IdentitySubject = $"sub_{Guid.NewGuid():N}",
            Unit = "kg",
            RestSeconds = 90,
            TrackRir = true
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        db.CurrentUser = user.Id;
        var token = NewSecret();
        var challenge = await pairings.Start($"watch_install_{Guid.NewGuid():N}", "Wear Test Watch", token, default);
        await pairings.Approve(challenge.Code, default);

        return (user, token);
    }

    private async Task<(Guid WorkoutId, Guid SetId, int Revision)> StartWorkoutWithSet(Guid userId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        var templates = scope.ServiceProvider.GetRequiredService<TemplateService>();
        var workouts = scope.ServiceProvider.GetRequiredService<WorkoutService>();

        db.CurrentUser = null;
        if (!await db.Exercises.AnyAsync(e => e.Slug == "bench"))
        {
            await CatalogSeed.Apply(db, [new SeedExercise("bench", "Bench press", "Chest", "Barbell", null)], false, default);
        }
        var exerciseId = (await db.Exercises.SingleAsync(e => e.Slug == "bench")).Id;

        db.CurrentUser = userId;
        var template = await templates.Create(
            new TemplateInput("Push", "Chest", null,
                [new TemplateExerciseInput(exerciseId, "Bench press", null, [new SetPrescription(8, 10, 8, 90, null, null, null)])],
                null, null),
            null, 1, 0, default);

        var session = await workouts.Start(template.Id, null, default);
        var setId = session.Exercises.Single().Sets.Single().Id;
        return (session.Id, setId, session.Revision);
    }

    private static string NewSecret()
        => Convert.ToBase64String(Guid.NewGuid().ToByteArray()) + Convert.ToBase64String(Guid.NewGuid().ToByteArray());

    public async ValueTask DisposeAsync()
    {
        client.Dispose();
        await factory.DisposeAsync();
        SqliteConnection.ClearAllPools();
        try
        {
            if (File.Exists(dbPath)) File.Delete(dbPath);
        }
        catch
        {
            // Ignore temp file cleanup error
        }
    }
}
