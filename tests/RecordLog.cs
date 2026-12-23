using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// One logged set. A hold has seconds in place of reps.
internal sealed record Logged(double? Kg, int? Reps, double? SystemKg = null, string? Rir = null, int? Seconds = null, bool Warmup = false)
{
    public static Logged Hold(double? kg, int seconds) => new(kg, null, Seconds: seconds);
}

/// One exercise's workouts, logged a day apart, and what the newest one earned.
internal sealed class RecordLog(Harness harness, Guid user, string name, string loadModel, string mode) : IAsyncDisposable
{
    private static readonly DateTime Day = new(2026, 10, 1, 10, 0, 0, DateTimeKind.Utc);
    private readonly Guid exercise = Guid.NewGuid();
    private readonly List<WorkoutSession> sessions = [];
    private List<CompletedSet> newest = [];
    private string name = name, loadModel = loadModel, mode = mode;

    public static async Task<RecordLog> Create(string name, string loadModel = LoadModels.External, string mode = ResistanceModes.External)
    {
        var harness = await Harness.Create();
        var user = await harness.SignIn();
        return new RecordLog(harness, user.Id, name, loadModel, mode);
    }

    public void Rename(string next) => name = next;
    public void Measure(string model, string resistance) => (loadModel, mode) = (model, resistance);

    public Task Workout(params Logged[] sets) => Save(sets.Select(set => (loadModel, mode, set)).ToArray(), oneRow: true);
    public Task WorkoutOf(params (string Model, string Mode, Logged Set)[] rows) => Save(rows, oneRow: false);

    private async Task Save((string Model, string Mode, Logged Set)[] sets, bool oneRow)
    {
        var finished = Day.AddDays(sessions.Count);
        var session = new WorkoutSession { UserId = user, Active = false, StartedAt = finished.AddHours(-1), FinishedAt = finished };
        harness.Db.Workouts.Add(session);
        sessions.Add(session);
        newest = [];
        SessionExercise? row = null;
        foreach (var (set, index) in sets.Select((set, index) => (set, index)))
        {
            if (row is null || !oneRow)
            {
                row = new SessionExercise { UserId = user, SessionId = session.Id, ExerciseId = exercise, NameSnapshot = name,
                    Position = oneRow ? 0 : index, LoadModel = set.Model };
                harness.Db.SessionExercises.Add(row);
            }
            var logged = new CompletedSet { UserId = user, SessionExerciseId = row.Id, Done = true, Position = oneRow ? index : 0,
                WeightKg = set.Set.Kg, Reps = set.Set.Reps, DurationSeconds = set.Set.Seconds, Warmup = set.Set.Warmup,
                SystemLoadKg = set.Set.SystemKg, Rir = set.Set.Rir, ResistanceMode = set.Mode };
            harness.Db.Sets.Add(logged);
            newest.Add(logged);
        }
        await harness.Db.SaveChangesAsync();
    }

    /// Logs one more set as its own workout and says what kind of record it is, if any.
    public async Task<string?> Newest(Logged set)
    {
        await Workout(set);
        return Assert.Single(await NewestSets());
    }

    /// Whether each set of the newest workout is a strength record, a rep record or both.
    public async Task<IEnumerable<string?>> NewestSets()
    {
        var result = await Records();
        return newest.Select(set => result.SetPrs.GetValueOrDefault(set.Id).PrKind).ToList();
    }

    /// Every record each set of the newest workout holds: "e1rm", "reps", "both", "heaviest", "longest".
    /// Read twice, worked out afresh and from the stored summaries the app reads, which must agree.
    public async Task<IEnumerable<string>> NewestMarks()
    {
        var fresh = (await Records()).SetPrs;
        var stored = (await WorkoutPrReadService.Get(harness.Db, [sessions[^1]], default)).SetPrs;
        return newest.Select(set =>
        {
            var record = fresh.GetValueOrDefault(set.Id);
            Assert.Equal(record, stored.GetValueOrDefault(set.Id));
            var marks = new[] { record.PrKind, record.PrHeaviest ? "heaviest" : null, record.PrLongest ? "longest" : null }.OfType<string>().ToList();
            Assert.Equal(marks.Count > 0, record.IsPr);
            return string.Join(" ", marks);
        }).ToList();
    }

    public async Task<string> NewestMark(Logged set)
    {
        await Workout(set);
        return Assert.Single(await NewestMarks());
    }

    /// Which of the newest workout's rows hold a record, in order.
    public async Task<IEnumerable<bool>> NewestRows()
    {
        var result = await Records();
        return newest.Select(set => set.SessionExerciseId).Distinct().Select(id => result.ExercisePrs[id].IsPr).ToList();
    }

    public async Task<int> NewestCount() => (await Records()).SessionPrCounts[sessions[^1].Id];

    private Task<WorkoutRecords> Records() => WorkoutViewBuilder.ComputePrs(harness.Db, [sessions[^1]], default);

    public ValueTask DisposeAsync() => harness.DisposeAsync();
}
