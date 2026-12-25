using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Workout.Api.Services.AI.Tools;
using Xunit;
using static Workout.Tests.Logged;

namespace Workout.Tests;

/// The exercise page's longest and heaviest hold. They read a set the way the trophies do, so a hold that earned
/// one is never missing from the page, and a warm-up or technique set never appears there.
public sealed class ExerciseHoldRecordTests
{
    private static readonly DateTime Day = new(2026, 10, 1, 10, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task The_longest_and_the_heaviest_hold_each_keep_their_own_set_and_day()
    {
        await using var log = await Log.Create("Weighted plank");
        await log.Workout(Hold(10, 60), Hold(20, 45));
        await log.Workout(Hold(null, 90), Hold(30, 20), Hold(30, 25));

        var insight = await log.Insight();
        Assert.Equal((90, null, new DateOnly(2026, 10, 2)), (insight.LongestHoldSeconds, insight.LongestHoldWeightKg, insight.LongestHoldDate));
        Assert.Equal((30, 25, new DateOnly(2026, 10, 2)), (insight.HeaviestHoldKg, insight.HeaviestHoldSeconds, insight.HeaviestHoldDate));
        Assert.Equal([60, 90], insight.Points.Select(point => point.HoldSeconds));
    }

    [Theory]
    [InlineData("Weighted plank", 20d)] // the harder of two equal holds, whichever came first
    [InlineData("Assisted plank", 10d)] // there the weight is help, so less of it is harder
    public async Task Equal_holds_name_the_harder_one(string name, double kg)
    {
        await using var log = await Log.Create(name);
        await log.Workout(Hold(10, 60));
        await log.Workout(Hold(20, 60));
        Assert.Equal(kg, (await log.Insight()).LongestHoldWeightKg);
    }

    [Fact]
    public async Task Equal_holds_at_one_weight_keep_the_first_day()
    {
        await using var log = await Log.Create("Weighted plank");
        await log.Workout(Hold(20, 60));
        await log.Workout(Hold(20, 60));
        var insight = await log.Insight();
        Assert.Equal(new DateOnly(2026, 10, 1), insight.LongestHoldDate);
        Assert.Equal(new DateOnly(2026, 10, 1), insight.HeaviestHoldDate);
    }

    [Fact]
    public async Task Help_is_never_the_heaviest_hold()
    {
        await using var log = await Log.Create("Assisted plank");
        await log.Workout(Hold(20, 60));
        Assert.Null((await log.Insight()).HeaviestHoldKg);
    }

    [Theory]
    [InlineData(ResistanceModes.Added, 15d)]
    [InlineData(ResistanceModes.Assistance, null)]
    [InlineData(ResistanceModes.Bodyweight, null)]
    public async Task A_bodyweight_hold_counts_what_was_added(string mode, double? heaviest)
    {
        await using var log = await Log.Create("Dead hang", LoadModels.FullBodyweight, mode);
        await log.Workout(new Logged(mode == ResistanceModes.Bodyweight ? null : 15, null, 95, Seconds: 40));
        var insight = await log.Insight();
        Assert.Equal(40, insight.LongestHoldSeconds);
        Assert.Equal(heaviest, insight.HeaviestHoldKg);
    }

    [Fact]
    public async Task Warm_ups_and_technique_sets_hold_nothing()
    {
        await using var log = await Log.Create("Weighted plank");
        await log.Workout(["myo-reps", null], Hold(40, 120), Hold(20, 30), new Logged(50, null, Seconds: 200, Warmup: true));
        var insight = await log.Insight();
        Assert.Equal((30, 20), (insight.LongestHoldSeconds, insight.HeaviestHoldKg));
    }

    [Fact]
    public async Task Reps_are_never_read_as_a_hold_nor_a_hold_as_reps()
    {
        await using var log = await Log.Create("Bench press");
        await log.Workout(new Logged(100, 8));
        var reps = await log.Insight();
        Assert.Null(reps.LongestHoldSeconds);
        Assert.Null(reps.HeaviestHoldKg);
        Assert.Null(Assert.Single(reps.Points).HoldSeconds);

        await log.Workout(Hold(120, 30));
        var both = await log.Insight();
        Assert.Equal((100, 8), (both.HeaviestKg, both.RepPr));
        Assert.Equal((30, 120), (both.LongestHoldSeconds, both.HeaviestHoldKg));
    }

    [Fact]
    public async Task Ask_AI_reads_the_same_holds_as_the_page()
    {
        await using var log = await Log.Create("Weighted plank");
        await log.Workout(Hold(10, 90), Hold(20, 45));
        var records = await log.AskAi();
        Assert.Equal(new(90, 10, "2026-10-01"), records.LongestHold);
        Assert.Equal(new(45, 20, "2026-10-01"), records.HeaviestHold);
    }

    /// One library exercise's workouts, logged a day apart.
    private sealed class Log(Harness harness, Guid exercise, string name, string loadModel, string mode) : IAsyncDisposable
    {
        private int workouts;

        public static async Task<Log> Create(string name, string loadModel = LoadModels.External, string mode = ResistanceModes.External)
        {
            var harness = await Harness.Create();
            await harness.SignIn();
            await harness.Seed(new SeedExercise("hold", name, "Abs", "Dumbbell", null, 2.5, loadModel, TrackingMode: TrackingModes.Duration));
            return new Log(harness, await harness.ExerciseId("hold"), name, loadModel, mode);
        }

        public Task Workout(params Logged[] sets) => Workout([], sets);

        public async Task Workout(string?[] techniques, params Logged[] sets)
        {
            var user = harness.Db.CurrentUser!.Value;
            var finished = Day.AddDays(workouts++);
            var session = new WorkoutSession { UserId = user, Name = "Core", Active = false, StartedAt = finished.AddHours(-1), FinishedAt = finished };
            harness.Db.Workouts.Add(session);
            var plan = sets.Select((_, index) => new SetPrescription(30, 60, null, 90, null, null, techniques.ElementAtOrDefault(index))).ToList();
            var row = new SessionExercise { UserId = user, SessionId = session.Id, ExerciseId = exercise, NameSnapshot = name,
                LoadModel = loadModel, PrescriptionJson = Json.Write(plan) };
            harness.Db.SessionExercises.Add(row);
            harness.Db.Sets.AddRange(sets.Select((set, index) => new CompletedSet { UserId = user, SessionExerciseId = row.Id, Done = true,
                Position = index, WeightKg = set.Kg, Reps = set.Reps, DurationSeconds = set.Seconds, Warmup = set.Warmup,
                SystemLoadKg = set.SystemKg, ResistanceMode = mode }));
            await harness.Db.SaveChangesAsync();
        }

        public Task<ExerciseInsight> Insight() => new ExerciseService(harness.Db).Insight(exercise, "all", 0, 20, default);

        public async Task<ExerciseRecordsSummary.Records> AskAi()
            => (await ExerciseRecordsSummary.Read(new ExerciseService(harness.Db), exercise, "kg", TimeZoneInfo.Utc, default))!;

        public ValueTask DisposeAsync() => harness.DisposeAsync();
    }
}
