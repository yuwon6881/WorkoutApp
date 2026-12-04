using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// The personal API's next-workout and trend reads reuse the app's own planning and analytics,
/// so their figures must match what the app shows and never invent unknown values.
public sealed class PersonalApiReadsTests
{
    private static PersonalNextWorkoutService Next(Harness h) => new(h.Db, h.Programs, h.Workouts);
    private static PersonalTrendsService Trends(Harness h) => new(h.Db, new ExerciseService(h.Db), h.MuscleBalance);

    private static async Task<(Harness h, Guid benchId)> Ready()
    {
        var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null, 2.5));
        return (h, await h.ExerciseId("bench"));
    }

    private static async Task LogBench(Harness h, Guid templateId, double weightKg, int reps)
    {
        var session = await h.Workouts.Start(templateId, null, default);
        var exercise = session.Exercises.Single();
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(exercise.ExerciseId, exercise.Name, null, exercise.Prescription,
                [new SetInput(weightKg, reps, 8, true, Id: exercise.Sets.First(set => !set.Warmup).Id)], Id: exercise.Id)],
            session.Revision, null), default);
        await h.Workouts.Finish(session.Id, null, default);
    }

    [Fact]
    public async Task NextWorkout_matches_start_preview_for_the_active_standalone_workout()
    {
        var (h, benchId) = await Ready();
        await using var _ = h;
        var warmup = Harness.Set(5, 5) with { Warmup = true };
        var template = await h.Templates.Create(Harness.Template("Push day",
            Harness.Exercise(benchId, "Bench press", warmup, warmup, warmup, Harness.Set(8, 10), Harness.Set(8, 10))), null, 1, 0, default);
        await LogBench(h, template.Id, 80, 10);
        template = await h.Templates.Get(template.Id, default);
        await h.ActiveSlot.SetTemplateActive(template.Id, true, template.Revision, default);

        var next = await Next(h).Get(default);
        var preview = await h.Workouts.StartPreview(template.Id, default);

        Assert.Equal("ready", next.Status);
        Assert.Equal("standalone", next.Source);
        Assert.Equal("kg", next.Unit);
        Assert.Equal(template.Id, next.Workout!.TemplateId);
        var exercise = Assert.Single(next.Workout.Exercises);
        Assert.Equal("Bench press", exercise.Name);
        var previewSets = Assert.Single(preview).Sets;
        Assert.Equal(previewSets.Where(set => !set.Warmup).Select(set => (set.Position, set.Warmup, set.WeightKg)),
            exercise.Sets.Where(set => !set.Warmup).Select(set => (set.Position, set.Warmup, set.SuggestedLoadKg)));
        var working = exercise.Sets.Where(set => !set.Warmup).ToList();
        Assert.All(working, set =>
        {
            Assert.NotNull(set.SuggestedLoadKg);
            Assert.NotNull(set.SuggestedReps);
            Assert.False(string.IsNullOrWhiteSpace(set.Reason));
            Assert.Null(set.LoadUnknownReason);
            Assert.Equal(8, set.Prescription!.RepMin);
        });
        Assert.Equal([1, 2], working.Select(set => set.WorkingSet ?? 0));
        var warm = exercise.Sets.Where(set => set.Warmup).ToList();
        Assert.Equal([40, 60, 80], warm.Select(set => set.WarmupTargetPercent!.Value));
        Assert.Equal(warm.Select(set => set.SuggestedLoadKg).Order(), warm.Select(set => set.SuggestedLoadKg));
        Assert.All(warm, set =>
        {
            Assert.True(set.SuggestedLoadKg is > 0 && set.SuggestedLoadKg < working[0].SuggestedLoadKg);
            Assert.Equal(ResistanceModes.External, set.ResistanceMode);
            Assert.Null(set.LoadUnknownReason);
        });
    }

    [Fact]
    public async Task NextWorkout_keeps_an_unknown_percentage_load_absent_with_its_reason()
    {
        var (h, benchId) = await Ready();
        await using var _ = h;
        var template = await h.Templates.Create(Harness.Template("Heavy",
            Harness.Exercise(benchId, "Bench press", Harness.Set(5, 5) with { LoadText = "80%" })), null, 1, 0, default);
        await h.ActiveSlot.SetTemplateActive(template.Id, true, template.Revision, default);

        var set = Assert.Single(Assert.Single((await Next(h).Get(default)).Workout!.Exercises).Sets);

        Assert.Null(set.SuggestedLoadKg);
        Assert.False(string.IsNullOrWhiteSpace(set.LoadUnknownReason));
        Assert.Equal(set.Reason, set.LoadUnknownReason);
    }

    [Fact]
    public async Task NextWorkout_follows_the_active_program_and_stays_inside_the_account()
    {
        var (h, benchId) = await Ready();
        await using var _ = h;
        var program = await h.Programs.Create(new ProgramInput("Block",
        [
            new ProgramWorkoutInput(1, "Day A", "Push", null, [Harness.Exercise(benchId, "Bench press", Harness.Set(8, 10))]),
            new ProgramWorkoutInput(1, "Day B", "Push", null, [Harness.Exercise(benchId, "Bench press", Harness.Set(6, 8))])
        ]), true, null, default);
        var expected = (await h.Programs.Get(program.Id, default)).NextTemplateId;

        var next = await Next(h).Get(default);

        Assert.Equal("ready", next.Status);
        Assert.Equal("program", next.Source);
        Assert.Equal(program.Id, next.Program!.Id);
        Assert.Equal(expected, next.Workout!.TemplateId);
        Assert.Equal("Day A", next.Workout.Name);

        await h.SignIn("bob");
        var other = await Next(h).Get(default);
        Assert.Equal("no_active_slot", other.Status);
        Assert.Null(other.Workout);
        Assert.Null(other.Program);
    }

    [Fact]
    public async Task Trends_reuse_the_exercise_insight_and_muscle_balance_for_long_ranges()
    {
        var (h, benchId) = await Ready();
        await using var _ = h;
        var template = await h.Templates.Create(Harness.Template("Push day",
            Harness.Exercise(benchId, "Bench press", Harness.Set(5, 5))), null, 1, 0, default);
        await LogBench(h, template.Id, 100, 5);

        foreach (var range in new[] { "6m", "1y", "all" })
        {
            var trends = await Trends(h).Get(range, "UTC", null, default);
            var insight = await new ExerciseService(h.Db).Insight(benchId, range, 0, 1, default, "UTC");
            var bench = Assert.Single(trends.Exercises);
            Assert.Equal(benchId, bench.ExerciseId);
            Assert.Equal(range == "6m" ? "week" : "month", trends.Bucket);
            Assert.Equal(insight.Points.Single().Estimated1RmKg, bench.BestEstimated1RmKg);
            Assert.Equal(500, bench.VolumeKg);
            var period = Assert.Single(bench.Periods);
            Assert.Equal(1, period.Sessions);
            Assert.Equal(500, period.VolumeKg);
            Assert.Equal(range, trends.Muscles.Range);
            Assert.Equal(1, trends.Muscles.Sessions);
            Assert.Equal(1, trends.Muscles.TotalSets);
        }
    }

    [Fact]
    public async Task Trends_reject_unbounded_or_invalid_requests()
    {
        var (h, _) = await Ready();
        await using var __ = h;
        var service = Trends(h);

        Assert.Equal(400, (await Assert.ThrowsAsync<DomainException>(() => service.Get("3m", "UTC", null, default))).Status);
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainException>(() => service.Get("1y", null, null, default))).Status);
        var many = Enumerable.Range(0, PersonalTrendsService.MaxExercises + 1).Select(_ => Guid.NewGuid()).ToList();
        Assert.Equal(400, (await Assert.ThrowsAsync<DomainException>(() => service.Get("1y", "UTC", many, default))).Status);

        var empty = await service.Get("all", "UTC", null, default);
        Assert.Empty(empty.Exercises);
        Assert.Equal(0, empty.Muscles.Sessions);
        Assert.Equal(empty.To, empty.From);
    }
}
