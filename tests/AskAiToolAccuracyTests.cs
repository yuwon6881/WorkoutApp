using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Workout.Api.Services.AI;
using Workout.Api.Services.AI.Tools;
using Xunit;

namespace Workout.Tests;

/// What a tool says must be what the app would say: the same day, the same exercise, the same minutes.
/// Each call goes through the real executor, so the in-app result bound applies too.
public sealed class AskAiToolAccuracyTests
{
    private const string KualaLumpur = "Asia/Kuala_Lumpur";

    private static AiToolContext Context(string zone = "UTC", string unit = "kg", bool trackRir = true)
        => new(unit, DateOnly.FromDateTime(DateTime.UtcNow), timeZone: zone, trackRir: trackRir);

    private static async Task<(JsonElement Data, AiToolExecution Execution)> Run(IAiTool tool, object args, AiToolContext context)
    {
        var executor = new AiToolExecutor(new AiToolRegistry([tool]), NullLogger<AiToolExecutor>.Instance);
        var execution = await executor.ExecuteAsync(new AiFunctionCall("test", tool.Name, JsonSerializer.Serialize(args)), context, default);
        Assert.True(execution.Succeeded, execution.Output);
        return (JsonDocument.Parse(execution.Output).RootElement.GetProperty("data"), execution);
    }

    private static List<string> Names(JsonElement data)
        => [.. data.GetProperty("exercises").EnumerateArray().Select(row => row.GetProperty("name").GetString()!)];

    /// A finished workout of one exercise, written directly so its times are exact.
    private static async Task<WorkoutSession> Finished(Harness h, Guid? exerciseId, string name, DateTime started, DateTime finished,
        Action<WorkoutSession>? adjust = null, params CompletedSet[] sets)
    {
        var user = h.Db.CurrentUser!.Value;
        var session = new WorkoutSession { UserId = user, Name = "Session", Active = false, StartedAt = started, FinishedAt = finished };
        adjust?.Invoke(session);
        var exercise = new SessionExercise { UserId = user, SessionId = session.Id, ExerciseId = exerciseId, NameSnapshot = name };
        h.Db.Workouts.Add(session);
        h.Db.SessionExercises.Add(exercise);
        foreach (var set in sets) { set.UserId = user; set.SessionExerciseId = exercise.Id; h.Db.Sets.Add(set); }
        await h.Db.SaveChangesAsync();
        return session;
    }

    private static CompletedSet Done(double weight, int reps, int position = 0)
        => new() { Position = position, WorkingSetOrdinal = position + 1, Done = true, WeightKg = weight, Reps = reps, Rir = "2", Rpe = 8 };

    private static DateTime Utc(int day, int hour, int minute = 0) => new(2026, 9, day, hour, minute, 0, DateTimeKind.Utc);

    [Fact]
    public async Task Muscle_balance_is_dated_in_the_users_zone_whatever_zone_the_model_names()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var tool = new GetMuscleBalanceTool(h.MuscleBalance);

        // Fourteen hours ahead and twelve behind are never on the same date.
        foreach (var zone in new[] { "Pacific/Kiritimati", "Etc/GMT+12" })
        {
            var (data, _) = await Run(tool, new { range = "1w", timeZone = "UTC" }, Context(zone));
            var today = TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, TimeZoneInfo.FindSystemTimeZoneById(zone));
            Assert.Equal(today.ToString("yyyy-MM-dd"), data.GetProperty("toDate").GetString());
        }
        Assert.False(tool.ParametersSchema["properties"]!.AsObject().ContainsKey("timeZone"));
    }

    [Theory]
    [InlineData("1w")]
    [InlineData("1m")]
    [InlineData("3m")]
    [InlineData("6m")]
    [InlineData("1y")]
    [InlineData("all")]
    public async Task Muscle_balance_reads_every_range_the_app_offers(string range)
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var (data, _) = await Run(new GetMuscleBalanceTool(h.MuscleBalance), new { range }, Context());
        Assert.Equal(range, data.GetProperty("range").GetString());
    }

    [Fact]
    public async Task Progress_finds_an_exercise_by_any_spelling_the_library_accepts_or_by_id()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("db-incline-press", "DB Incline Press", "Chest", "Dumbbell", null, 2.5));
        var id = await h.ExerciseId("db-incline-press");
        await Finished(h, id, "DB Incline Press", Utc(1, 9), Utc(1, 10), null, Done(30, 8));

        foreach (var written in new[] { "Incline Dumbbell Press", "db-incline-press", id.ToString() })
        {
            var (data, _) = await Run(new GetExerciseProgressTool(h.Db), new { exercise = written }, Context());
            Assert.Equal("DB Incline Press", data.GetProperty("exercise").GetString());
            Assert.Single(data.GetProperty("sessions").EnumerateArray());
        }
    }

    [Fact]
    public async Task Progress_says_an_exercise_is_unknown_instead_of_reporting_an_empty_history()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("cable-row", "Seated cable row", "Back", "Cable", null, 2.5),
            new SeedExercise("squat", "Squat", "Quads", "Barbell", null, 2.5));
        var context = Context();

        var (data, _) = await Run(new GetExerciseProgressTool(h.Db), new { exercise = "Kneeling cable row" }, context);

        Assert.False(data.GetProperty("found").GetBoolean());
        Assert.False(data.TryGetProperty("sessions", out _));
        var closest = data.GetProperty("closest").EnumerateArray().First();
        Assert.Equal("Seated cable row", closest.GetProperty("name").GetString());
        // The model may offer to open what it was shown.
        Assert.True(context.Evidence.Contains(AiEvidenceLedger.Exercise, closest.GetProperty("exerciseId").GetString()));
    }

    [Fact]
    public async Task Progress_still_reads_a_movement_the_library_never_knew()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await Finished(h, null, "Atlas stone load", Utc(1, 9), Utc(1, 10), null, Done(80, 3));

        var (data, _) = await Run(new GetExerciseProgressTool(h.Db), new { exercise = "atlas stone load" }, Context());

        Assert.Single(data.GetProperty("sessions").EnumerateArray());
        Assert.False(data.TryGetProperty("muscle", out _));
    }

    [Fact]
    public async Task Progress_dates_a_record_and_its_session_on_the_same_local_day()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null, 2.5));
        // Half past midnight on the 30th where the lifter is, still the 29th in UTC.
        await Finished(h, await h.ExerciseId("bench"), "Bench press", Utc(29, 15, 30), Utc(29, 16, 30), null, Done(100, 5));

        var (data, _) = await Run(new GetExerciseProgressTool(h.Db), new { exercise = "Bench press" }, Context(KualaLumpur));

        Assert.Equal("2026-09-30", data.GetProperty("sessions")[0].GetProperty("date").GetString());
        var records = data.GetProperty("allTimeRecords");
        Assert.Equal("2026-09-30", records.GetProperty("heaviestSet").GetProperty("date").GetString());
        Assert.Equal("2026-09-30", records.GetProperty("lastPerformed").GetString());
    }

    [Fact]
    public async Task Catalog_search_matches_words_in_any_order_and_lists_the_closest_name_first()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("a", "Assisted bench press", "Chest", "Machine", null, 2.5),
            new SeedExercise("b", "Bench press", "Chest", "Barbell", null, 2.5),
            new SeedExercise("c", "DB Incline Press", "Chest", "Dumbbell", null, 2.5),
            new SeedExercise("d", "Leg press", "Quads", "Machine", null, 2.5));
        var tool = new GetExerciseCatalogTool(h.Db);

        Assert.Equal(["Bench press", "Assisted bench press"], Names((await Run(tool, new { query = "bench press" }, Context())).Data));
        Assert.Equal(["DB Incline Press"], Names((await Run(tool, new { query = "incline dumbbell press" }, Context())).Data));

        var (near, execution) = await Run(tool, new { query = "incline hammer press" }, Context());
        Assert.Equal("DB Incline Press", Names(near).First());
        Assert.True(execution.Approximate);
        Assert.False(string.IsNullOrWhiteSpace(near.GetProperty("message").GetString()));
    }

    [Fact]
    public async Task Catalog_filters_by_the_muscles_the_app_shows_not_only_the_stored_label()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("rdl", "Romanian deadlift", "Posterior chain", "Barbell", null, 2.5),
            new SeedExercise("curl", "Lying leg curl", "Posterior chain", "Machine", null, 2.5),
            new SeedExercise("bcurl", "Barbell curl", "Biceps and forearms", "Barbell", null, 2.5),
            new SeedExercise("row", "Barbell row", "Back", "Barbell", null, 2.5, SecondaryMuscles: ["Biceps"]));
        var tool = new GetExerciseCatalogTool(h.Db);

        Assert.Equal(["Lying leg curl", "Romanian deadlift"], Names((await Run(tool, new { muscle = "hamstrings" }, Context())).Data));
        // Direct work comes before work the muscle only helps with.
        Assert.Equal(["Barbell curl", "Barbell row"], Names((await Run(tool, new { muscle = "Biceps" }, Context())).Data));

        var (none, _) = await Run(tool, new { muscle = "Legs" }, Context());
        Assert.Empty(Names(none));
        Assert.Contains("Hamstrings", none.GetProperty("message").GetString());
    }

    [Fact]
    public async Task Detail_gives_local_times_and_the_same_length_as_the_history_and_the_app()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        // Paused at 16:20 and finished from another device at 16:30 without resuming: 50 minutes, 5 of them paused earlier.
        var session = await Finished(h, null, "Plank", Utc(29, 15, 30), Utc(29, 16, 30),
            row => { row.PausedAt = Utc(29, 16, 20); row.PausedSeconds = 300; }, Done(10, 5));
        var context = Context(KualaLumpur);

        var (detail, _) = await Run(new GetWorkoutDetailTool(h.Db), new { workoutId = session.Id }, context);
        var (history, _) = await Run(new GetWorkoutHistoryTool(h.Db), new { }, context);
        var activity = await h.Workouts.Activity(new DateOnly(2026, 9, 1), new DateOnly(2026, 9, 30), KualaLumpur, default);

        Assert.Equal("2026-09-29T23:30:00+08:00", detail.GetProperty("startedAt").GetString());
        Assert.Equal("2026-09-30T00:30:00+08:00", detail.GetProperty("finishedAt").GetString());
        Assert.Equal(45, detail.GetProperty("durationMinutes").GetInt32());
        Assert.Equal(45, history.GetProperty("workouts")[0].GetProperty("durationMinutes").GetInt32());
        Assert.Equal(45, Assert.Single(activity).TrainingMinutes);
    }

    private static async Task<SessionView> StartEightExercises(Harness h, int finishedBefore)
    {
        var seeds = Enumerable.Range(1, 8).Select(index => new SeedExercise($"lift-{index}", $"Barbell lift number {index}", "Chest", "Barbell", null, 2.5)).ToArray();
        await h.Seed(seeds);
        var exercises = new List<TemplateExerciseInput>();
        foreach (var seed in seeds)
            exercises.Add(Harness.Exercise(await h.ExerciseId(seed.Slug), seed.Name, Harness.Set(8, 10), Harness.Set(8, 10), Harness.Set(8, 10), Harness.Set(8, 10)));
        var template = await h.Templates.Create(Harness.Template("Full day", [.. exercises]), null, 1, 0, default);
        for (var round = 0; round < finishedBefore; round++)
        {
            var past = await h.Workouts.Start(template.Id, null, default);
            await h.Workouts.Save(past.Id, new SessionInput(null, [.. past.Exercises.Select(exercise =>
                new SessionExerciseInput(exercise.ExerciseId, exercise.Name, null, exercise.Prescription,
                    [.. exercise.Sets.Select(set => new SetInput(60, 9, 8, true, Id: set.Id, Rir: "2"))], Id: exercise.Id))], past.Revision, null), default);
            await h.Workouts.Finish(past.Id, null, default);
        }
        return await h.Workouts.Start(template.Id, null, default);
    }

    [Fact]
    public async Task A_full_workout_in_progress_fits_the_result_bound_with_its_targets_and_reasons()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await StartEightExercises(h, finishedBefore: 1);

        var (data, execution) = await Run(new GetActiveWorkoutTool(h.Db), new { }, Context());

        Assert.True(execution.Output.Length < AiTurnBudget.DefaultMaxCharactersPerResult);
        var exercise = data.GetProperty("exercises")[0];
        Assert.Equal("total", exercise.GetProperty("weightBasis").GetString());
        var sets = exercise.GetProperty("sets").EnumerateArray().ToList();
        Assert.All(sets, set => Assert.Equal("8-10 reps at RPE 8", set.GetProperty("target").GetString()));
        Assert.All(sets, set => Assert.True(set.TryGetProperty("suggestedWeight", out _)));
        Assert.False(string.IsNullOrWhiteSpace(sets[0].GetProperty("suggestionReason").GetString()));
    }

    [Fact]
    public async Task Detail_shows_what_was_asked_for_beside_what_was_done()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var session = await StartEightExercises(h, finishedBefore: 0);

        var (data, _) = await Run(new GetWorkoutDetailTool(h.Db), new { workoutId = session.Id }, Context());

        Assert.Equal("In Progress", data.GetProperty("status").GetString());
        Assert.False(data.TryGetProperty("finishedAt", out _));
        var exercise = data.GetProperty("exercises")[0];
        Assert.Equal("total", exercise.GetProperty("weightBasis").GetString());
        Assert.Equal(1, exercise.GetProperty("sets")[0].GetProperty("workingSet").GetInt32());
        Assert.Equal("8-10 reps at RPE 8", exercise.GetProperty("sets")[0].GetProperty("target").GetString());
    }

    [Fact]
    public async Task Program_overview_says_which_days_are_done_and_which_is_next()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null, 2.5));
        var bench = await h.ExerciseId("bench");
        ProgramWorkoutInput Day(string name) => new(1, name, "Push", null, [Harness.Exercise(bench, "Bench press", Harness.Set(8, 10))]);
        await h.Programs.Create(new ProgramInput("Block", [Day("Day A"), Day("Day B"), Day("Day C")]), true, null, default);
        var first = await h.Workouts.Start((await h.Programs.UpNext(default)).Next!.Id, null, default);
        var exercise = first.Exercises.Single();
        await h.Workouts.Save(first.Id, new SessionInput(null, [new SessionExerciseInput(exercise.ExerciseId, exercise.Name, null,
            exercise.Prescription, [new SetInput(80, 8, 8, true, Id: exercise.Sets[0].Id)], Id: exercise.Id)], first.Revision, null), default);
        await h.Workouts.Finish(first.Id, null, default);
        var next = (await h.Programs.UpNext(default)).Next!;

        var (data, _) = await Run(new GetProgramOverviewTool(h.Db), new { }, Context());

        Assert.Equal(["completed", "pending", "pending"], data.GetProperty("currentWeekTemplates").EnumerateArray()
            .Select(day => day.GetProperty("status").GetString()));
        Assert.Equal(next.Id.ToString(), data.GetProperty("nextTemplateId").GetString());
    }

    [Fact]
    public async Task Trends_rank_exercises_by_sessions_that_have_a_finished_set()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null, 2.5),
            new SeedExercise("squat", "Squat", "Quads", "Barbell", null, 2.5));
        var bench = await h.ExerciseId("bench");
        var squat = await h.ExerciseId("squat");
        var day = DateTime.UtcNow.Date.AddDays(-10);
        await Finished(h, bench, "Bench press", day.AddHours(9), day.AddHours(10), null, Done(100, 5));
        // Planned twice and never done: not training, so not among the most trained.
        for (var index = 1; index <= 2; index++)
            await Finished(h, squat, "Squat", day.AddDays(index).AddHours(9), day.AddDays(index).AddHours(10), null, new CompletedSet { WeightKg = 140, Reps = 5 });

        var trends = await new PersonalTrendsService(h.Db, new ExerciseService(h.Db), h.MuscleBalance).Get("6m", "UTC", null, default);

        Assert.Equal(["Bench press"], trends.Exercises.Select(row => row.Name));
    }
}
