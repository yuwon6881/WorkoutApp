using Microsoft.EntityFrameworkCore;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// Creating a program is repeated when its answer is lost on the way back. The repeat must open the
/// program the first request made, never refuse it or make a second one.
public sealed class ProgramCreateRetryTests
{
    private static async Task<(Harness H, ProgramInput Input)> Rig()
    {
        var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench Press", "Chest", "Barbell", null));
        var bench = await h.ExerciseId("bench");
        var day = new ProgramWorkoutInput(1, "Push", null, null, [Harness.Exercise(bench, "Bench Press", Harness.Set(8, 10))]);
        return (h, new ProgramInput("Block", [day, day with { Name = "Push again" }], Guid.NewGuid()));
    }

    [Fact]
    public async Task A_repeated_request_gives_back_the_program_it_already_created()
    {
        var (h, input) = await Rig();
        await using var _ = h;
        var first = await h.Programs.Create(input, false, null, default);

        var again = await h.Programs.Create(input, false, null, default);

        Assert.Equal(first.Id, again.Id);
        Assert.Equal(first.Revision, again.Revision);
        Assert.Equal(first.Workouts.Select(day => day.Id), again.Workouts.Select(day => day.Id));
        Assert.Equal(1, await h.Db.Programs.CountAsync());
    }

    [Fact]
    public async Task The_same_request_id_with_other_details_is_refused_and_changes_nothing()
    {
        var (h, input) = await Rig();
        await using var _ = h;
        await h.Programs.Create(input, false, null, default);

        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Programs.Create(input with { Name = "Renamed" }, false, null, default));

        Assert.Equal(409, failure.Status);
        Assert.Equal("Block", (await h.Db.Programs.AsNoTracking().SingleAsync()).Name);
    }

    [Fact]
    public async Task A_repeat_after_the_program_was_deleted_says_so_instead_of_making_it_again()
    {
        var (h, input) = await Rig();
        await using var _ = h;
        await h.Programs.Create(input, false, null, default);
        await h.Db.Programs.ExecuteDeleteAsync();

        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Programs.Create(input, false, null, default));

        Assert.Equal(409, failure.Status);
        Assert.Contains("deleted", failure.Message);
        Assert.Equal(0, await h.Db.Programs.CountAsync());
    }

    [Fact]
    public async Task Two_new_requests_make_two_programs()
    {
        var (h, input) = await Rig();
        await using var _ = h;
        await h.Programs.Create(input, false, null, default);
        await h.Programs.Create(input with { IdempotencyId = Guid.NewGuid() }, false, null, default);

        Assert.Equal(2, await h.Db.Programs.CountAsync());
    }
}
