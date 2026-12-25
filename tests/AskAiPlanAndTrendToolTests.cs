using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Workout.Api.Services.AI;
using Workout.Api.Services.AI.Agent;
using Workout.Api.Services.AI.Tools;
using Xunit;

namespace Workout.Tests;

/// Ask AI answers "what is next" and "how has it gone this year" from the services the personal API reads, and never
/// from figures of its own.
public sealed class AskAiPlanAndTrendToolTests
{
    private static AiToolContext Context(string unit = "kg", bool trackRir = true)
        => new(unit, DateOnly.FromDateTime(DateTime.UtcNow), trackRir: trackRir);

    private static async Task<(JsonElement Data, AiToolExecution Execution)> Run(IAiTool tool, object args, AiToolContext context)
    {
        var executor = new AiToolExecutor(new AiToolRegistry([tool]), NullLogger<AiToolExecutor>.Instance);
        var execution = await executor.ExecuteAsync(new AiFunctionCall("test", tool.Name, JsonSerializer.Serialize(args)), context, default);
        Assert.True(execution.Succeeded, execution.Output);
        return (JsonDocument.Parse(execution.Output).RootElement.GetProperty("data"), execution);
    }

    private static PersonalNextWorkoutService Next(Harness h) => new(h.Db, h.Programs, h.Workouts);
    private static PersonalTrendsService Trends(Harness h) => new(h.Db, new ExerciseService(h.Db), h.MuscleBalance);

    private static async Task<TemplateView> ActiveDay(Harness h, int exercises, params SetPrescription[] sets)
    {
        var seeds = Enumerable.Range(1, exercises).Select(index => new SeedExercise($"lift-{index}", $"Barbell lift number {index}", "Chest", "Barbell", null, 2.5)).ToArray();
        await h.Seed(seeds);
        var inputs = new List<TemplateExerciseInput>();
        foreach (var seed in seeds) inputs.Add(Harness.Exercise(await h.ExerciseId(seed.Slug), seed.Name, sets));
        var template = await h.Templates.Create(Harness.Template("Full day", [.. inputs]), null, 1, 0, default);
        await h.ActiveSlot.SetTemplateActive(template.Id, true, template.Revision, default);
        return await h.Templates.Get(template.Id, default);
    }

    [Fact]
    public async Task Next_workout_gives_the_plan_the_personal_API_gives_in_the_account_unit()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var warmup = Harness.Set(5, 5) with { Warmup = true };
        var template = await ActiveDay(h, 1, warmup, Harness.Set(8, 10), Harness.Set(8, 10));
        var past = await h.Workouts.Start(template.Id, null, default);
        var logged = past.Exercises.Single();
        await h.Workouts.Save(past.Id, new SessionInput(null, [new SessionExerciseInput(logged.ExerciseId, logged.Name, null, logged.Prescription,
            [.. logged.Sets.Select(set => new SetInput(80, 9, 8, true, Id: set.Id, Rir: "2", Warmup: set.Warmup))], Id: logged.Id)], past.Revision, null), default);
        await h.Workouts.Finish(past.Id, null, default);
        var slot = await h.Templates.Get(template.Id, default);
        await h.ActiveSlot.SetTemplateActive(template.Id, false, slot.Revision, default);
        slot = await h.Templates.Get(template.Id, default);
        await h.ActiveSlot.SetTemplateActive(template.Id, true, slot.Revision, default);
        var expected = Assert.Single((await Next(h).Get(default)).Workout!.Exercises);
        var context = Context("lb");

        var (data, _) = await Run(new GetNextWorkoutTool(h.Db, Next(h)), new { }, context);

        Assert.Equal("ready", data.GetProperty("status").GetString());
        Assert.Equal("lb", data.GetProperty("weightUnit").GetString());
        var exercise = Assert.Single(data.GetProperty("workout").GetProperty("exercises").EnumerateArray());
        var sets = exercise.GetProperty("sets").EnumerateArray().ToList();
        Assert.Equal(expected.Sets.Select(set => AiToolUnits.Weight(set.SuggestedLoadKg, "lb")), sets.Select(set => (double?)set.GetProperty("suggestedWeight").GetDouble()));
        Assert.Equal("8-10 reps at RPE 8", sets[1].GetProperty("target").GetString());
        Assert.True(sets[0].GetProperty("warmup").GetBoolean());
        Assert.False(string.IsNullOrWhiteSpace(sets[1].GetProperty("reason").GetString()));
        Assert.True(context.Evidence.Contains(AiEvidenceLedger.Template, template.Id.ToString()));
        Assert.True(context.Evidence.Contains(AiEvidenceLedger.Exercise, expected.ExerciseId.ToString()));
    }

    [Fact]
    public async Task A_long_next_workout_fits_one_result_and_hides_effort_when_it_is_not_tracked()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await ActiveDay(h, 10, Harness.Set(8, 10), Harness.Set(8, 10), Harness.Set(8, 10), Harness.Set(8, 10));

        var (data, execution) = await Run(new GetNextWorkoutTool(h.Db, Next(h)), new { }, Context(trackRir: false));

        Assert.True(execution.Output.Length < AiTurnBudget.DefaultMaxCharactersPerResult);
        Assert.Equal(10, data.GetProperty("workout").GetProperty("exercises").GetArrayLength());
        var set = data.GetProperty("workout").GetProperty("exercises")[0].GetProperty("sets")[0];
        Assert.Equal("8-10 reps", set.GetProperty("target").GetString());
        Assert.False(set.TryGetProperty("suggestedRir", out _));
    }

    [Fact]
    public async Task Next_workout_says_there_is_nothing_to_plan_without_inventing_one()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var (data, _) = await Run(new GetNextWorkoutTool(h.Db, Next(h)), new { }, Context());
        Assert.Equal("no_active_slot", data.GetProperty("status").GetString());
        Assert.False(data.TryGetProperty("workout", out _));
    }

    /// One done set of every lift each week, back from ten days ago.
    private static async Task TrainWeekly(Harness h, int lifts, int weeks)
    {
        var user = h.Db.CurrentUser!.Value;
        var seeds = Enumerable.Range(1, lifts).Select(index => new SeedExercise($"lift-{index}", $"Barbell lift number {index}", "Chest", "Barbell", null, 2.5)).ToArray();
        await h.Seed(seeds);
        var ids = new List<Guid>();
        foreach (var seed in seeds) ids.Add(await h.ExerciseId(seed.Slug));
        for (var week = 0; week < weeks; week++)
        {
            var start = DateTime.UtcNow.Date.AddDays(-10 - 7 * week).AddHours(9);
            var session = new WorkoutSession { UserId = user, Name = "Session", Active = false, StartedAt = start, FinishedAt = start.AddHours(1) };
            h.Db.Workouts.Add(session);
            for (var index = 0; index < lifts; index++)
            {
                var exercise = new SessionExercise { UserId = user, SessionId = session.Id, ExerciseId = ids[index], NameSnapshot = seeds[index].Name, Position = index };
                h.Db.SessionExercises.Add(exercise);
                h.Db.Sets.Add(new CompletedSet { UserId = user, SessionExerciseId = exercise.Id, WorkingSetOrdinal = 1, Done = true, WeightKg = 100.25 - week, Reps = 5, Rir = "2", Rpe = 8 });
            }
        }
        await h.Db.SaveChangesAsync();
    }

    [Fact]
    public async Task Trends_match_the_personal_API_and_fit_one_result_over_half_a_year_of_weeks()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await TrainWeekly(h, lifts: 6, weeks: 24);

        var (data, execution) = await Run(new GetTrainingTrendsTool(h.Db, Trends(h)), new { }, Context("lb"));

        Assert.True(execution.Output.Length < AiTurnBudget.DefaultMaxCharactersPerResult);
        var exercises = data.GetProperty("exercises").EnumerateArray().ToList();
        Assert.Equal(5, exercises.Count);
        var row = exercises[0];
        var expected = Assert.Single((await Trends(h).Get("6m", "UTC", [row.GetProperty("exerciseId").GetGuid()], default)).Exercises);
        Assert.Equal(expected.Name, row.GetProperty("name").GetString());
        Assert.Equal(AiToolUnits.Weight(expected.BestEstimated1RmKg, "lb"), row.GetProperty("bestE1rm").GetDouble());
        Assert.Equal(AiToolUnits.Weight(expected.VolumeKg, "lb"), row.GetProperty("volume").GetDouble());
        Assert.Equal(expected.Periods.Count, row.GetProperty("periods").GetArrayLength());
    }

    [Fact]
    public async Task Trends_resolve_names_and_say_which_ones_they_could_not()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await TrainWeekly(h, lifts: 2, weeks: 2);
        var tool = new GetTrainingTrendsTool(h.Db, Trends(h));

        var (data, _) = await Run(tool, new { range = "1y", exercises = new[] { "BB lift number 2", "Zercher carry" } }, Context());
        Assert.Equal("Barbell lift number 2", Assert.Single(data.GetProperty("exercises").EnumerateArray()).GetProperty("name").GetString());
        Assert.Equal("Zercher carry", Assert.Single(data.GetProperty("unknownExercises").EnumerateArray()).GetProperty("exercise").GetString());

        // Asking only for an unknown one must not fall back to the most-trained exercises.
        var (none, _) = await Run(tool, new { exercises = new[] { "Zercher carry" } }, Context());
        Assert.False(none.GetProperty("found").GetBoolean());
        Assert.False(none.TryGetProperty("exercises", out _));
    }

    [Fact]
    public void A_list_argument_is_bounded_and_accepts_one_text()
    {
        Assert.Equal(["Squat"], AiToolArgs.Parse("{\"exercises\":\"Squat\"}").OptionalStrings("exercises", 5, 160));
        Assert.Equal(["Squat", "Row"], AiToolArgs.Parse("{\"exercises\":[\" Squat \",\"\",\"squat\",\"Row\"]}").OptionalStrings("exercises", 5, 160));
        Assert.Empty(AiToolArgs.Parse("{}").OptionalStrings("exercises", 5, 160));
        foreach (var bad in new[] { "{\"exercises\":[1]}", "{\"exercises\":{}}", "{\"exercises\":[\"a\",\"b\"]}", "{\"exercises\":[\"too long\"]}" })
            Assert.Throws<AiToolArgumentException>(() => AiToolArgs.Parse(bad).OptionalStrings("exercises", 1, 3));
    }

    [Fact]
    public async Task Opening_the_programs_screen_needs_no_record_and_carries_none()
    {
        var proposer = new AiActionProposer(Context());
        await proposer.ProposeAsync("{\"actions\":[{\"type\":\"openProgram\",\"payload\":{\"programId\":\"made-up\"}}]}", default);
        var action = Assert.Single(proposer.Accepted);
        Assert.Equal("openProgram", action.Type);
        Assert.Empty(action.Payload);
    }
}
