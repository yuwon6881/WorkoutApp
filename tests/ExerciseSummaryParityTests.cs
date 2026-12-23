using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// The exercise insight is read from per-workout summaries. These tests hold it to the answer the
/// earlier whole-history calculation gives (`LegacyInsight`, kept here as the oracle) over years of
/// randomized training, through edits and deletions, and show that a steady-state read no longer
/// touches the sets.
public sealed class ExerciseSummaryParityTests
{
    private static readonly DateTime Start = new(2017, 2, 6, 17, 30, 0, DateTimeKind.Utc);

    [Theory]
    [InlineData(11, LoadModels.External)]
    [InlineData(29, LoadModels.External)]
    [InlineData(47, LoadModels.FullBodyweight)]
    [InlineData(83, LoadModels.RepsOnly)]
    public async Task Summaries_reproduce_the_whole_history_calculation(int seed, string loadModel)
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("lift", "Lift", "Chest", "Barbell", null, 2.5, loadModel));
        var id = await h.ExerciseId("lift");
        var sessions = History(h, id, loadModel, new Random(seed), 260);
        await h.Db.SaveChangesAsync();

        await AssertParity(h, id, "Europe/London");

        // Correct an old set, delete a workout, and add one: each is picked up before the next read.
        var oldSet = await h.Db.Sets.Where(set => set.Done && !set.Warmup).OrderBy(set => set.Id).FirstAsync();
        oldSet.WeightKg = 300;
        oldSet.Reps = 3;
        oldSet.Rir = "0";
        // A timed one too: the heaviest hold of an exercise that takes a weight, and nothing to one that does not.
        var oldHold = await h.Db.Sets.Where(set => set.Done && !set.Warmup && set.DurationSeconds != null && set.Id != oldSet.Id
            && h.Db.SessionExercises.Any(row => row.Id == set.SessionExerciseId && row.ExerciseId == id)).OrderBy(set => set.Id).FirstAsync();
        oldHold.WeightKg = 310;
        await h.Db.SaveChangesAsync();
        await h.Workouts.DeleteFromHistory(sessions[17], default);
        History(h, id, loadModel, new Random(seed + 1), 3, Start.AddDays(900));
        await h.Db.SaveChangesAsync();
        h.Db.ChangeTracker.Clear();

        await AssertParity(h, id, "America/Los_Angeles");
    }

    [Fact]
    public async Task A_steady_state_insight_read_touches_no_sets()
    {
        var observer = new SetReads();
        await using var h = await Harness.Create(observer: observer);
        await h.SignIn();
        await h.Seed(new SeedExercise("lift", "Lift", "Chest", "Barbell", null));
        var id = await h.ExerciseId("lift");
        History(h, id, LoadModels.External, new Random(5), 400);
        await h.Db.SaveChangesAsync();
        var service = new ExerciseService(h.Db);
        // The first read builds the summaries the migration left pending.
        await service.Insight(id, "all", 0, 20, default);

        observer.Count = 0;
        var insight = await service.Insight(id, "3m", 2, 20, default);
        Assert.Equal(0, observer.Count);
        Assert.Equal(20, insight.History.Count);

        // A new workout rebuilds that workout alone.
        History(h, id, LoadModels.External, new Random(6), 1, Start.AddDays(2000));
        await h.Db.SaveChangesAsync();
        observer.Count = 0;
        await service.Insight(id, "all", 0, 20, default);
        Assert.Equal(1, observer.Count);
        Assert.Empty(await h.Db.PendingExerciseSummaries.ToListAsync());
    }

    [Fact]
    public async Task Summaries_written_by_an_older_calculator_are_rebuilt_before_they_are_read()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("lift", "Lift", "Chest", "Barbell", null));
        var id = await h.ExerciseId("lift");
        History(h, id, LoadModels.External, new Random(9), 40);
        await h.Db.SaveChangesAsync();
        var service = new ExerciseService(h.Db);
        var expected = Json.Write(await service.Insight(id, "all", 0, 100, default));
        foreach (var summary in await h.Db.ExerciseSessionSummaries.ToListAsync())
        {
            summary.Version = 0;
            summary.Estimated1RmKg = 9999;
        }
        await h.Db.SaveChangesAsync();
        h.Db.ChangeTracker.Clear();

        Assert.Equal(expected, Json.Write(await service.Insight(id, "all", 0, 100, default)));
    }

    private static async Task AssertParity(Harness h, Guid id, string timeZone)
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById(timeZone);
        var service = new ExerciseService(h.Db);
        var actual = await service.Insight(id, "all", 0, 100, default, timeZone);
        var history = new List<ExerciseHistoryRow>(actual.History);
        for (var page = 1; history.Count < actual.TotalHistoryRows; page++)
            history.AddRange((await service.Insight(id, "all", page, 100, default, timeZone)).History);
        var expected = await LegacyInsight.Build(h.Db, id, zone);

        Assert.True(actual.Sessions > 50);
        Assert.Equal(Json.Write(expected.Points), Json.Write(actual.Points));
        Assert.Equal(Json.Write(expected.History), Json.Write(history));
        Assert.Equal(Json.Write(expected.Lifetime), Json.Write(actual with { Points = [], History = [], Page = 0, Size = 0, PointsTotal = null }));
    }

    /// Workouts on separate days with a mix of the awkward cases: skipped rows, warm-ups, unlogged
    /// and timed sets, unknown loads and reps, technique sets, a movement done twice in a workout,
    /// and another exercise beside it.
    private static List<Guid> History(Harness h, Guid exerciseId, string loadModel, Random random, int count, DateTime? from = null)
    {
        var user = h.Db.CurrentUser!.Value;
        var ids = new List<Guid>();
        for (var index = 0; index < count; index++)
        {
            var finishedAt = (from ?? Start).AddDays(index * 3).AddMinutes(random.Next(0, 600));
            var session = new WorkoutSession
            {
                UserId = user, Name = $"Day {index}", Active = false, StartedAt = finishedAt.AddHours(-1), FinishedAt = finishedAt
            };
            h.Db.Workouts.Add(session);
            ids.Add(session.Id);
            var rows = random.Next(10) == 0 ? 2 : 1;
            for (var row = 0; row < rows; row++)
                AddRow(h, session, exerciseId, loadModel, row, random, skipped: random.Next(12) == 0);
            AddRow(h, session, null, LoadModels.External, rows, random, skipped: false);
        }
        return ids;
    }

    private static void AddRow(Harness h, WorkoutSession session, Guid? exerciseId, string loadModel, int position, Random random, bool skipped)
    {
        var sets = random.Next(2, 6);
        var prescriptions = Enumerable.Range(0, sets).Select(index => new SetPrescription(6, 10, null, 90, null, null,
            index == sets - 1 && random.Next(4) == 0 ? "myo-reps" : null, Rir: "2")).ToList();
        var row = new SessionExercise
        {
            UserId = session.UserId, SessionId = session.Id, ExerciseId = exerciseId, NameSnapshot = exerciseId is null ? "Other" : "Lift",
            Position = position, LoadModel = loadModel, PrescriptionJson = Json.Write(prescriptions)
        };
        h.Db.SessionExercises.Add(row);
        string?[] reserves = [null, "0", "1", "2", "3", "4", "5+"];
        for (var index = 0; index < sets; index++)
        {
            var load = random.Next(20) == 0 ? (double?)null : 40 + 2.5 * random.Next(0, 40);
            var done = !skipped && random.Next(8) != 0;
            int? duration = random.Next(40) == 0 ? 15 * random.Next(1, 5) : null;
            // A logged set needs reps or a time; an unlogged or timed one may have neither.
            int? reps = (duration is not null || !done) && random.Next(3) == 0 ? null : random.Next(1, 15);
            h.Db.Sets.Add(new CompletedSet
            {
                UserId = session.UserId, SessionExerciseId = row.Id, Position = index,
                Done = done,
                Warmup = index == 0 && random.Next(6) == 0,
                WorkingSetOrdinal = index + 1,
                DurationSeconds = duration,
                WeightKg = loadModel == LoadModels.RepsOnly ? null : load,
                SystemLoadKg = loadModel == LoadModels.FullBodyweight && load is { } bodyweight ? bodyweight + 40 : null,
                ResistanceMode = loadModel == LoadModels.FullBodyweight
                    ? random.Next(2) == 0 ? ResistanceModes.Added : ResistanceModes.Assistance
                    : loadModel == LoadModels.RepsOnly ? ResistanceModes.RepsOnly : ResistanceModes.External,
                Reps = reps,
                Rir = reserves[random.Next(reserves.Length)],
                Rpe = random.Next(10) == 0 ? 7 + random.Next(0, 4) : null
            });
        }
    }

    /// Counts commands that read the Sets table.
    private sealed class SetReads : DbCommandInterceptor
    {
        public int Count;

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData,
            InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("FROM \"Sets\"", StringComparison.Ordinal)) Interlocked.Increment(ref Count);
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }
}
