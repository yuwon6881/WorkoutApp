using Microsoft.EntityFrameworkCore;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class WatchStartWorkoutTests
{
    [Fact]
    public async Task The_watch_is_told_the_next_program_day_and_starts_exactly_that()
    {
        await using var harness = await Ready();
        var days = await Days(harness, "Upper", "Lower");

        var idle = await Read(harness);
        Assert.Null(idle.Session);
        Assert.Equal(new WatchNextWorkout(days[0], "Upper", 1, 1), idle.Next);

        var started = await Live(harness).Start(days[0], Guid.NewGuid(), default);
        Assert.Equal("Upper", started.Session!.Name);
        Assert.True(started.Session.Active);
        Assert.Null(started.Next);
        Assert.NotEqual(idle.Settings, started.Settings);
        Assert.Equal(started.Settings, (await Read(harness)).Settings);
    }

    [Fact]
    public async Task A_workout_that_is_not_next_is_refused_and_nothing_starts()
    {
        await using var harness = await Ready();
        var days = await Days(harness, "Upper", "Lower");

        var later = await Assert.ThrowsAsync<DomainException>(() => Live(harness).Start(days[1], Guid.NewGuid(), default));
        Assert.Equal(409, later.Status);
        var unknown = await Assert.ThrowsAsync<DomainException>(() => Live(harness).Start(Guid.NewGuid(), Guid.NewGuid(), default));
        Assert.Equal(409, unknown.Status);
        var unnamed = await Assert.ThrowsAsync<DomainException>(() => Live(harness).Start(days[0], Guid.Empty, default));
        Assert.Equal(400, unnamed.Status);
        Assert.False(await harness.Db.Workouts.AnyAsync());
    }

    [Fact]
    public async Task Asking_again_after_a_lost_answer_returns_the_same_workout()
    {
        await using var harness = await Ready();
        var days = await Days(harness, "Upper");
        var attempt = Guid.NewGuid();

        var first = await Live(harness).Start(days[0], attempt, default);
        var again = await Live(harness).Start(days[0], attempt, default);

        Assert.Equal(first.Session!.Id, again.Session!.Id);
        Assert.Equal(1, await harness.Db.Workouts.CountAsync());
        // Another press is another start, and only one workout can be open.
        var second = await Assert.ThrowsAsync<DomainException>(() => Live(harness).Start(days[0], Guid.NewGuid(), default));
        Assert.Equal(409, second.Status);
    }

    [Fact]
    public async Task With_no_plan_there_is_nothing_to_start_and_a_saved_workout_has_no_week()
    {
        await using var harness = await Ready();
        var empty = await Read(harness);
        Assert.Null(empty.Next);

        var exerciseId = await harness.ExerciseId("bench");
        var saved = await harness.Templates.Create(
            Harness.Template("Push", Harness.Exercise(exerciseId, "Bench press", Harness.Set(8, 10))), null, 1, 0, default);

        var idle = await Read(harness);
        Assert.Equal(new WatchNextWorkout(saved.Id, "Push", null, 1), idle.Next);
        // A new plan moves the tag, so a watch waiting with nothing open reads it.
        Assert.NotEqual(empty.Settings, idle.Settings);
    }

    [Fact]
    public async Task Finishing_the_day_offers_the_following_one()
    {
        await using var harness = await Ready();
        var days = await Days(harness, "Upper", "Lower");
        var session = (await Live(harness).Start(days[0], Guid.NewGuid(), default)).Session!;
        using var log = System.Text.Json.JsonDocument.Parse($$"""
            {"revision":{{session.Revision}},"mutationId":"{{Guid.NewGuid()}}","weightKg":60,"reps":8,"done":true}
            """);
        var logged = await harness.Workouts.PatchSet(session.Id, session.Exercises.Single().Sets[0].Id, log.RootElement.Clone(), default);
        await harness.Workouts.Finish(session.Id, logged.Revision, default);

        Assert.Equal("Lower", (await Read(harness)).Next?.Name);
    }

    private static WatchLiveWorkoutService Live(Harness harness) => new(harness.Db, harness.Programs, harness.Workouts);

    private static async Task<WatchLiveWorkout> Read(Harness harness)
        => await Live(harness).Get(await harness.Db.Users.AsNoTracking().SingleAsync(user => user.Id == harness.Db.CurrentUser), default);

    private static async Task<Harness> Ready()
    {
        var harness = await Harness.Create();
        await harness.SignIn();
        await harness.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null));
        return harness;
    }

    private static async Task<Guid[]> Days(Harness harness, params string[] names)
    {
        var exerciseId = await harness.ExerciseId("bench");
        var program = await harness.Programs.Create(new ProgramInput("Block", names.Select(name =>
            new ProgramWorkoutInput(1, name, "Push", null, [Harness.Exercise(exerciseId, "Bench press", Harness.Set(8, 10))])).ToList()), true, null, default);
        return program.Workouts.OrderBy(day => day.Position).Select(day => day.Id).ToArray();
    }
}
