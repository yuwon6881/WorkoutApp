using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// Opening the app only reads, in a fixed few trips to the database, unless the program's saved week has to be put right.
public sealed class LaunchReadTests
{
    private sealed class Commands : DbCommandInterceptor
    {
        public List<string> Sql { get; } = [];
        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken ct = default)
        { Sql.Add(command.CommandText); return ValueTask.FromResult(result); }
        public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<int> result, CancellationToken ct = default)
        { Sql.Add(command.CommandText); return ValueTask.FromResult(result); }
    }

    private static async Task<(Harness Harness, Commands Commands, Guid Program)> Program()
    {
        var commands = new Commands();
        var h = await Harness.Create(observer: commands);
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench", "Chest", "Barbell", null));
        var bench = await h.ExerciseId("bench");
        var program = await h.Programs.Create(new ProgramInput("Block", [.. Enumerable.Range(1, 3).SelectMany(week => new[] { "Push", "Pull" }
            .Select(name => new ProgramWorkoutInput(week, name, "", null, [Harness.Exercise(bench, "Bench", Harness.Set(8, 10)),
                Harness.Exercise(bench, "Row", Harness.Set(6, 8))])))]), true, null, default);
        h.Db.ChangeTracker.Clear();
        commands.Sql.Clear();
        return (h, commands, program.Id);
    }

    [Fact]
    public async Task A_program_that_is_up_to_date_is_read_in_a_few_trips_and_nothing_is_written()
    {
        var (h, commands, _) = await Program();
        await using var harness = h;
        var (program, next) = await h.Programs.Launch(default);
        Assert.Equal(("Push", 2), (next!.Name, next.ExerciseCount));
        Assert.Equal(next.Id, program!.NextTemplateId);
        Assert.InRange(commands.Sql.Count, 1, 5);
        Assert.All(commands.Sql, sql => Assert.StartsWith("SELECT", sql.TrimStart()));
        Assert.Empty(h.Db.ChangeTracker.Entries());
    }

    [Fact]
    public async Task The_program_list_is_only_read_as_well()
    {
        var (h, commands, id) = await Program();
        await using var harness = h;
        Assert.Equal(id, Assert.Single(await h.Programs.List(default)).Id);
        Assert.All(commands.Sql, sql => Assert.StartsWith("SELECT", sql.TrimStart()));
    }

    [Fact]
    public async Task A_program_without_a_run_still_gets_one_on_its_first_read()
    {
        var (h, _, id) = await Program();
        await using var harness = h;
        await h.Db.ProgramDayProgresses.ExecuteDeleteAsync();
        await h.Db.ProgramRuns.ExecuteDeleteAsync();
        var (program, next) = await h.Programs.Launch(default);
        Assert.Equal("Push", next!.Name);
        Assert.NotNull(program!.Progress);
        Assert.Equal(id, (await h.Db.ProgramRuns.SingleAsync()).ProgramId);
    }

    [Fact]
    public async Task A_day_without_its_status_gets_one()
    {
        var (h, _, _) = await Program();
        await using var harness = h;
        var first = (await h.Programs.Launch(default)).Next!.Id;
        await h.Db.ProgramDayProgresses.Where(day => day.TemplateId == first).ExecuteDeleteAsync();
        Assert.Equal(first, (await h.Programs.Launch(default)).Next!.Id);
        Assert.Equal(1, await h.Db.ProgramDayProgresses.CountAsync(day => day.TemplateId == first));
    }

    [Fact]
    public async Task A_week_with_every_day_passed_moves_on_and_a_finished_program_is_left_alone()
    {
        var (h, commands, _) = await Program();
        await using var harness = h;
        await h.Db.ProgramDayProgresses.ExecuteUpdateAsync(day => day.SetProperty(x => x.Status, ProgramDayStatus.Skipped));
        Assert.Equal(2, (await h.Programs.Launch(default)).Next!.Week);
        await h.Db.ProgramDayProgresses.ExecuteUpdateAsync(day => day.SetProperty(x => x.Status, ProgramDayStatus.Skipped));
        await h.Db.ProgramRuns.ExecuteUpdateAsync(run => run.SetProperty(x => x.CompletedAt, DateTime.UtcNow));
        h.Db.ChangeTracker.Clear();
        commands.Sql.Clear();
        Assert.Null((await h.Programs.Launch(default)).Next);
        Assert.All(commands.Sql, sql => Assert.StartsWith("SELECT", sql.TrimStart()));
    }

    [Fact]
    public async Task The_gym_in_use_is_found_from_what_the_launch_has_read()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        Assert.Null(await GymProfiles.Launch(h.Db, null, default));
        var gym = await GymProfiles.EnsureActive(h.Db, default);
        Assert.Equal(gym, (await GymProfiles.Launch(h.Db, gym, default))!.Active.Id);
        // One that is gone counts as none, as it does everywhere else.
        Assert.Null(await GymProfiles.Launch(h.Db, Guid.NewGuid(), default));
    }
}
