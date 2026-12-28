using System.Net.Http.Json;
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

/// The whole way round over HTTP: an installed watch app finishes as it always has, and the phone finds the
/// question in its launch summary, reads it and answers it.
public sealed class WatchPlanReviewEndpointTests : IAsyncDisposable
{
    private readonly string dbPath = Path.Combine(Path.GetTempPath(), $"watch_plan_review_{Guid.NewGuid():N}.db");
    private readonly WebApplicationFactory<Program> factory;

    public WatchPlanReviewEndpointTests() => factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
    {
        builder.UseEnvironment("Development");
        builder.UseSetting("Database:SqlitePath", dbPath);
    });

    [Fact]
    public async Task A_watch_finish_reaches_the_phones_launch_summary_and_leaves_it_with_the_answer()
    {
        var (session, program, watch, phone) = await SwappedWorkout();
        Assert.Empty((await Launch(phone)).GetProperty("planReviews").EnumerateArray());

        var finish = await watch.PostAsJsonAsync($"/api/watch/workouts/{session.Id}/finish",
            new { revision = session.Revision, mutationId = Guid.NewGuid(), finishedAt = DateTimeOffset.UtcNow });
        finish.EnsureSuccessStatusCode();

        Assert.Equal(session.Id, Assert.Single((await Launch(phone)).GetProperty("planReviews").EnumerateArray()).GetGuid());
        var review = await Read(await phone.PostAsync("/api/workouts/plan-reviews/next", null));
        Assert.Equal("Upper", review.GetProperty("workout").GetProperty("name").GetString());
        var preview = review.GetProperty("preview");
        var option = Assert.Single(preview.GetProperty("options").EnumerateArray());

        var answer = await Read(await phone.PostAsJsonAsync($"/api/workouts/{session.Id}/plan-review", new
        {
            mutationId = Guid.NewGuid(),
            planUpdate = new
            {
                scope = "selected",
                changesHash = preview.GetProperty("changesHash"),
                programRevision = preview.GetProperty("programRevision"),
                dayRevisions = preview.GetProperty("dayRevisions"),
                selected = new Dictionary<string, JsonElement[]>
                {
                    [option.GetProperty("key").GetString()!] = option.GetProperty("targets").EnumerateArray().Select(t => t.GetProperty("id")).ToArray()
                }
            }
        }));

        Assert.Single(answer.GetProperty("programUpdates").EnumerateArray());
        Assert.Empty((await Launch(phone)).GetProperty("planReviews").EnumerateArray());
        // Nothing left to ask is an empty answer, which the app reads as null.
        Assert.Equal("", await (await phone.PostAsync("/api/workouts/plan-reviews/next", null)).Content.ReadAsStringAsync());
        var days = (await Read(await phone.GetAsync($"/api/programs/{program}"))).GetProperty("workouts").EnumerateArray();
        Assert.Equal(["Bench press", "Machine press"], days.Select(day => day.GetProperty("exercises")[0].GetProperty("sourceName").GetString()));
    }

    [Fact]
    public async Task The_same_workout_finished_on_the_phone_leaves_no_question()
    {
        var (session, _, _, phone) = await SwappedWorkout();
        (await phone.PostAsJsonAsync($"/api/workouts/{session.Id}/finish",
            new { revision = session.Revision, mutationId = Guid.NewGuid(), finishedAt = DateTimeOffset.UtcNow })).EnsureSuccessStatusCode();

        Assert.Empty((await Launch(phone)).GetProperty("planReviews").EnumerateArray());
    }

    private static async Task<JsonElement> Launch(HttpClient phone) => await Read(await phone.GetAsync("/api/bootstrap/launch"));

    private static async Task<JsonElement> Read(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, text);
        return JsonDocument.Parse(text).RootElement.Clone();
    }

    private async Task<(SessionView Session, Guid Program, HttpClient Watch, HttpClient Phone)> SwappedWorkout()
    {
        var phone = factory.CreateClient(new() { BaseAddress = new Uri("https://localhost") });
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        await CatalogSeed.Apply(db, [new SeedExercise("bench", "Bench press", "Chest", "Barbell", null),
            new SeedExercise("machine", "Machine press", "Chest", "Machine", null)], false, default);
        var bench = (await db.Exercises.SingleAsync(e => e.Slug == "bench")).Id;
        var machine = (await db.Exercises.SingleAsync(e => e.Slug == "machine")).Id;
        var cookie = Guid.NewGuid().ToString("N");
        var user = new AppUser { DisplayName = "lifter", IdentitySubject = Guid.NewGuid().ToString() };
        db.Users.Add(user);
        db.Sessions.Add(new AuthSession { UserId = user.Id, Hash = AuthService.Hash(cookie), Expires = DateTime.UtcNow.AddDays(1) });
        await db.SaveChangesAsync();
        db.CurrentUser = user.Id;

        var token = $"{Guid.NewGuid():N}{Guid.NewGuid():N}";
        var pairings = scope.ServiceProvider.GetRequiredService<WatchPairingService>();
        await pairings.Approve((await pairings.Start($"watch_{Guid.NewGuid():N}", "Watch", token, default)).Code, default);
        var watch = factory.CreateClient(new() { BaseAddress = new Uri("https://localhost") });
        watch.DefaultRequestHeaders.Add(WatchAuthentication.DeviceTokenHeader, token);
        phone.DefaultRequestHeaders.Add("Origin", "https://localhost");
        phone.DefaultRequestHeaders.Add("X-Workout-Request", "1");
        phone.DefaultRequestHeaders.Add("Cookie", $"{AuthService.Cookie}={cookie}");

        var program = await scope.ServiceProvider.GetRequiredService<ProgramService>().Create(new ProgramInput("Program", Enumerable.Range(1, 2)
            .Select(week => new ProgramWorkoutInput(week, "Upper", null, null, [Harness.Exercise(bench, "Bench press", Harness.Set(8, 10))])).ToList()), true, null, default);
        var workouts = scope.ServiceProvider.GetRequiredService<WorkoutService>();
        var session = await workouts.Start(program.Workouts.Single(day => day.Week == 1).Id, null, default);
        session = await workouts.Swap(session.Id, new SessionSubstitutionInput(session.Exercises[0].Id, machine, "Machine press", session.Revision, null), default);
        session = await workouts.Save(session.Id, new SessionInput(null, [new SessionExerciseInput(machine, "Machine press", null,
            session.Exercises[0].Prescription, [new SetInput(60, 8, 8, true, Id: session.Exercises[0].Sets[0].Id)], Id: session.Exercises[0].Id)], session.Revision, null), default);
        return (session, program.Id, watch, phone);
    }

    public async ValueTask DisposeAsync()
    {
        await factory.DisposeAsync();
        SqliteConnection.ClearAllPools();
        if (File.Exists(dbPath)) File.Delete(dbPath);
    }
}
