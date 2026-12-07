using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// Years of training must keep informing progression and stay whole in exercise details. Each test
/// builds the long history directly, the way a decade of finished workouts sits in the database.
public sealed class LongHistoryTests
{
    private static readonly DateTime Start = new(2016, 1, 4, 18, 0, 0, DateTimeKind.Utc);

    private sealed record Row(Guid? ExerciseId, string Name, double? Load, int? Reps, bool Done = true);

    /// One finished workout holding the given exercise rows, each with one working set.
    private static Guid Finished(Harness h, DateTime finishedAt, params Row[] rows)
        => Finished(h, Guid.NewGuid(), finishedAt, rows);

    private static Guid Finished(Harness h, Guid sessionId, DateTime finishedAt, params Row[] rows)
    {
        var user = h.Db.CurrentUser!.Value;
        h.Db.Workouts.Add(new WorkoutSession
        {
            UserId = user, Id = sessionId, Name = "Session", Active = false,
            StartedAt = finishedAt.AddHours(-1), FinishedAt = finishedAt
        });
        for (var position = 0; position < rows.Length; position++)
        {
            var row = rows[position];
            var exerciseRowId = Guid.NewGuid();
            h.Db.SessionExercises.Add(new SessionExercise
            {
                UserId = user, Id = exerciseRowId, SessionId = sessionId, ExerciseId = row.ExerciseId,
                NameSnapshot = row.Name, Position = position, LoadModel = LoadModels.External
            });
            h.Db.Sets.Add(new CompletedSet
            {
                UserId = user, Id = Guid.NewGuid(), SessionExerciseId = exerciseRowId, Position = 0, WorkingSetOrdinal = 1,
                WeightKg = row.Load, Reps = row.Reps, Rir = row.Done ? "2" : null, Done = row.Done
            });
        }
        return sessionId;
    }

    private static async Task<(Harness H, Guid BenchId)> Ready()
    {
        var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null));
        return (h, await h.ExerciseId("bench"));
    }

    [Fact]
    public async Task An_unlinked_exercise_keeps_its_history_behind_sixty_other_unlinked_entries()
    {
        var (h, _) = await Ready();
        await using var owned = h;
        Finished(h, Start, new Row(null, "Banded hip march", 45, 10));
        for (var day = 1; day <= 200; day++)
            Finished(h, Start.AddDays(day), new Row(null, $"Accessory {day}", 20, 12));
        await h.Db.SaveChangesAsync();

        var history = await h.Workouts.PreviousExposures(null, "banded hip-march", default);

        Assert.Equal(45, Assert.Single(history[1]).LoadKg);
    }

    [Fact]
    public async Task An_unlinked_exercise_reads_its_newest_thirty_sessions_across_many_pages()
    {
        var (h, _) = await Ready();
        await using var owned = h;
        for (var day = 0; day < 1200; day++)
            Finished(h, Start.AddDays(day), day % 30 == 0 ? new Row(null, "Banded hip march", 40 + day / 30, 10) : new Row(null, $"Accessory {day}", 20, 12));
        await h.Db.SaveChangesAsync();

        var history = (await h.Workouts.PreviousExposures(null, "Banded hip march", default))[1];

        Assert.Equal(30, history.Select(exposure => exposure.SessionId).Distinct().Count());
        Assert.Equal(79, history[0].LoadKg);
        Assert.Equal(50, history[^1].LoadKg);
    }

    [Fact]
    public async Task Skipped_occurrences_do_not_push_completed_sets_out_of_progression()
    {
        var (h, benchId) = await Ready();
        await using var owned = h;
        Finished(h, Start, new Row(benchId, "Bench press", 100, 5));
        // The slot stayed in the program but was never done: no completed set in forty workouts.
        for (var day = 1; day <= 40; day++)
            Finished(h, Start.AddDays(day), new Row(benchId, "Bench press", null, null, Done: false));
        await h.Db.SaveChangesAsync();

        var history = await h.Workouts.PreviousExposures(benchId, "Bench press", default);

        Assert.Equal(100, Assert.Single(history[1]).LoadKg);
    }

    [Fact]
    public async Task A_movement_done_in_several_rows_of_a_workout_still_reads_thirty_sessions()
    {
        var (h, benchId) = await Ready();
        await using var owned = h;
        // Four bench rows per workout fill the 120-row recent window with thirty sessions, the
        // oldest of them possibly cut part-way, so the read falls back to whole sessions.
        for (var day = 0; day < 40; day++)
            Finished(h, Start.AddDays(day), Enumerable.Range(0, 4).Select(_ => new Row(benchId, "Bench press", 60 + day, 5)).ToArray());
        await h.Db.SaveChangesAsync();

        var history = (await h.Workouts.PreviousExposures(benchId, "Bench press", default))[1];

        Assert.Equal(30, history.Select(exposure => exposure.SessionId).Distinct().Count());
        Assert.Equal(120, history.Count);
        Assert.Equal(99, history[0].LoadKg);
        Assert.Equal(70, history[^1].LoadKg);
    }

    [Fact]
    public async Task A_lifetime_chart_spans_the_whole_history_and_keeps_every_record()
    {
        var (h, benchId) = await Ready();
        await using var owned = h;
        const int sessions = 2600;
        for (var day = 0; day < sessions; day++)
        {
            // The heaviest bench of all was in the first year.
            var load = day == 100 ? 180 : 60 + day % 40;
            Finished(h, Start.AddDays(day), new Row(benchId, "Bench press", load, 5));
        }
        await h.Db.SaveChangesAsync();

        var insight = await new ExerciseService(h.Db).Insight(benchId, "all", 0, 20, default);

        Assert.Equal(sessions, insight.Sessions);
        Assert.Equal(sessions, insight.PointsTotal);
        Assert.Equal(ExerciseService.MaxPointsPerRange, insight.Points.Count);
        Assert.Equal(DateOnly.FromDateTime(Start), insight.Points[0].Date);
        Assert.Equal(DateOnly.FromDateTime(Start.AddDays(sessions - 1)), insight.Points[^1].Date);
        Assert.Contains(insight.Points, point => point.LoadKg == 180 && point.Date == insight.HeaviestDate);
        Assert.Equal(insight.Points.OrderBy(point => point.Date).Select(point => point.SessionId), insight.Points.Select(point => point.SessionId));
    }

    [Fact]
    public void Thinning_keeps_first_last_and_each_metric_record_and_spreads_across_the_range()
    {
        var points = Enumerable.Range(0, 5000).Select(index => new ExerciseMetricPoint(
            DateOnly.FromDateTime(Start.AddDays(index)), Guid.NewGuid(), "Session",
            index == 1234 ? 300 : 100 + index % 7, index == 4000 ? 250 : 80, index == 10 ? 9999 : 400, index == 2500 ? 30 : 5, false)).ToList();

        var sampled = ExerciseChartSampling.Sample(points, 200);

        Assert.Equal(200, sampled.Count);
        Assert.Same(points[0], sampled[0]);
        Assert.Same(points[^1], sampled[^1]);
        Assert.Contains(points[1234], sampled);
        Assert.Contains(points[4000], sampled);
        Assert.Contains(points[10], sampled);
        Assert.Contains(points[2500], sampled);
        Assert.Equal(sampled.OrderBy(point => point.Date), sampled);
        // Every tenth of the range is represented, not only its newest sessions.
        Assert.All(Enumerable.Range(0, 10), tenth => Assert.Contains(sampled,
            point => point.Date.DayNumber - points[0].Date.DayNumber is var offset && offset >= tenth * 500 && offset < (tenth + 1) * 500));
        Assert.Equal(points.Take(3), ExerciseChartSampling.Sample(points.Take(3).ToList(), 200));
    }

    [Fact]
    public async Task Same_day_sessions_chart_and_list_in_the_order_they_were_finished()
    {
        var (h, benchId) = await Ready();
        await using var owned = h;
        var morning = Start.Date.AddHours(7);
        // The later session is written first and carries the smaller id, so neither row order nor
        // id order matches the order they were trained in.
        var evening = Finished(h, new Guid("00000000-0000-0000-0000-000000000001"), morning.AddHours(12), new Row(benchId, "Bench press", 90, 5));
        var early = Finished(h, new Guid("ffffffff-0000-0000-0000-000000000001"), morning, new Row(benchId, "Bench press", 80, 5));
        await h.Db.SaveChangesAsync();

        var insight = await new ExerciseService(h.Db).Insight(benchId, "all", 0, 20, default);

        Assert.Equal([early, evening], insight.Points.Select(point => point.SessionId));
        Assert.Equal([evening, early], insight.History.Select(row => row.SessionId));
    }

    [Fact]
    public async Task Ask_AI_set_history_skips_occurrences_with_no_completed_set()
    {
        var (h, benchId) = await Ready();
        await using var owned = h;
        var done = Finished(h, Start, new Row(benchId, "Bench press", 100, 5));
        for (var day = 1; day <= 10; day++)
            Finished(h, Start.AddDays(day), new Row(benchId, "Bench press", null, null, Done: false));
        await h.Db.SaveChangesAsync();

        var history = new Workout.Api.Services.AI.Tools.ExerciseSetHistory(h.Db,
            new Workout.Api.Services.AI.Tools.AiToolContext("kg", DateOnly.FromDateTime(Start.AddDays(20))));
        var (sessions, more) = await history.Completed(benchId, "Bench press", null, 5, default);

        Assert.Equal(done.ToString(), Assert.Single(sessions).WorkoutId);
        Assert.False(more);
    }

    [Fact]
    public async Task Lifetime_progress_keeps_one_entry_for_an_exercise_logged_under_two_names()
    {
        var (h, benchId) = await Ready();
        await using var owned = h;
        Finished(h, Start, new Row(benchId, "Barbell bench press", 90, 5));
        Finished(h, Start.AddDays(2), new Row(benchId, "Bench press", 100, 5));
        Finished(h, Start.AddDays(3), new Row(null, "Banded Hip-March", 20, 10));
        Finished(h, Start.AddDays(4), new Row(null, "banded hip march", 25, 10));
        await h.Db.SaveChangesAsync();

        using var cache = new Microsoft.Extensions.Caching.Memory.MemoryCache(new Microsoft.Extensions.Caching.Memory.MemoryCacheOptions());
        var progress = System.Text.Json.JsonSerializer.SerializeToElement(await ProgressReadService.Get(h.Db, cache, default), Json.Options);
        var exercises = progress.GetProperty("exercises").EnumerateArray().ToList();

        Assert.Equal(2, exercises.Count);
        var bench = Assert.Single(exercises, exercise => exercise.GetProperty("exerciseId").ValueKind != System.Text.Json.JsonValueKind.Null);
        Assert.Equal("Bench press", bench.GetProperty("exercise").GetString());
        Assert.Equal(2, bench.GetProperty("sessions").GetInt32());
        Assert.Equal(100, bench.GetProperty("heaviestKg").GetDouble());
        var march = Assert.Single(exercises, exercise => exercise.GetProperty("exerciseId").ValueKind == System.Text.Json.JsonValueKind.Null);
        Assert.Equal("banded hip march", march.GetProperty("exercise").GetString());
        Assert.Equal(2, march.GetProperty("sessions").GetInt32());
    }

    [Fact]
    public async Task A_tied_record_keeps_the_date_it_was_first_achieved()
    {
        var (h, benchId) = await Ready();
        await using var owned = h;
        // Written newest first, so the database's own order would name the latest tie.
        foreach (var year in new[] { 2032, 2029, 2027 })
            Finished(h, new DateTime(year, 3, 1, 18, 0, 0, DateTimeKind.Utc), new Row(benchId, "Bench press", 150, 5));
        await h.Db.SaveChangesAsync();

        var insight = await new ExerciseService(h.Db).Insight(benchId, "all", 0, 20, default);

        var first = new DateOnly(2027, 3, 1);
        Assert.Equal(first, insight.Estimated1RmDate);
        Assert.Equal(first, insight.HeaviestDate);
        Assert.Equal(first, insight.LargestSetVolumeDate);
        Assert.Equal(first, insight.LargestSessionVolumeDate);
        Assert.Equal(first, insight.RepPrDate);
        Assert.Equal(new DateOnly(2032, 3, 1), insight.LastPerformedDate);
    }
}
