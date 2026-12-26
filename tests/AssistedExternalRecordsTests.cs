using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class AssistedExternalRecordsTests
{
    private static async Task<Guid> LogSession(Harness h, Guid exerciseId, string name, string loadModel, string resistanceMode,
        DateTime finishedAt, params (double? WeightKg, int Reps, double? Rpe)[] sets)
    {
        var user = h.Db.CurrentUser!.Value;
        var session = new WorkoutSession
        {
            UserId = user, Name = "Workout", Active = false, StartedAt = finishedAt.AddHours(-1), FinishedAt = finishedAt
        };
        h.Db.Workouts.Add(session);
        var plans = Enumerable.Range(0, sets.Length).Select(_ => new SetPrescription(8, 12, null, 90, null, null, null, Rir: "2")).ToList();
        var ex = new SessionExercise
        {
            UserId = user, SessionId = session.Id, ExerciseId = exerciseId, NameSnapshot = name,
            Position = 0, LoadModel = loadModel, PrescriptionJson = Json.Write(plans)
        };
        h.Db.SessionExercises.Add(ex);
        for (var i = 0; i < sets.Length; i++)
        {
            h.Db.Sets.Add(new CompletedSet
            {
                UserId = user, SessionExerciseId = ex.Id, Position = i, WorkingSetOrdinal = i + 1,
                Done = true, Warmup = false, ResistanceMode = resistanceMode,
                WeightKg = sets[i].WeightKg,
                SystemLoadKg = loadModel == LoadModels.FullBodyweight && sets[i].WeightKg is { } w ? 80 - w : null,
                Reps = sets[i].Reps, Rpe = sets[i].Rpe, Rir = sets[i].Rpe is { } rpe ? (10 - rpe).ToString("0") : null
            });
        }
        await h.Db.SaveChangesAsync();
        await ExerciseSummaryPendingWriter.Write(h.Db, [(user, session.Id)], default);
        return session.Id;
    }

    [Fact]
    public void Accounting_and_summary_builder_exclude_external_assistance_from_volume_and_1rm()
    {
        var exId = Guid.NewGuid();
        var sessionId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var row = new SessionExercise { Id = Guid.NewGuid(), ExerciseId = exId, NameSnapshot = "Assisted Dip Machine", LoadModel = LoadModels.External, PrescriptionJson = "[]" };
        var sets = new[]
        {
            new CompletedSet { Id = Guid.NewGuid(), SessionExerciseId = row.Id, Position = 0, Done = true, Warmup = false, WeightKg = 40, Reps = 10, Rpe = 8, ResistanceMode = ResistanceModes.External },
            new CompletedSet { Id = Guid.NewGuid(), SessionExerciseId = row.Id, Position = 1, Done = true, Warmup = false, WeightKg = 35, Reps = 8, Rpe = 9, ResistanceMode = ResistanceModes.External }
        };

        var volume = WorkoutAccounting.Volume([row], sets);
        Assert.Null(volume.External);
        Assert.Null(volume.System);

        var built = ExerciseSessionSummaryBuilder.Build(userId, exId, sessionId, DateTime.UtcNow,
            [new ExerciseSessionSummaryBuilder.Row(row.Id, sessionId, exId, row.NameSnapshot, row.LoadModel, row.PrescriptionJson)],
            sets.Select(s => new ExerciseSessionSummaryBuilder.Set(s.Id, s.SessionExerciseId, s.Done, s.Warmup, s.DurationSeconds,
                s.Position, s.WeightKg, s.SystemLoadKg, s.Reps, s.Rpe, s.Rir, s.ResistanceMode)).ToList());

        Assert.Equal(4, ExerciseSessionSummaryBuilder.Version);
        Assert.Equal(4, built.Summary.Version);
        Assert.Equal(LoadModels.External, built.Summary.LoadModel);
        Assert.Null(built.Summary.Estimated1RmKg);
        Assert.Null(built.Summary.RecordEstimated1RmKg);
        Assert.Null(built.Summary.BestLoadKg);
        Assert.Null(built.Summary.ExternalLoadMaxKg);
        Assert.Null(built.Summary.VolumeKg);
        Assert.Null(built.Summary.LargestSetVolumeKg);
        Assert.False(built.Summary.Partial);
        Assert.Equal(35, built.Summary.AssistanceMinKg);
        Assert.Equal(10, built.Summary.MaxReps);
        Assert.Empty(built.RepBests);
    }

    [Fact]
    public async Task External_assisted_machine_reports_lowest_assistance_and_reps_with_no_volume_or_1rm_across_readers()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var exercises = new ExerciseService(h.Db);
        var custom = await exercises.Create(new CustomExerciseInput(
            "Assisted Dip Machine", "Chest", "Machine", 5.0, LoadModels.External), default);
        var day1 = new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc);
        var day2 = day1.AddDays(3);

        await LogSession(h, custom.Id, custom.Name, LoadModels.External, ResistanceModes.External, day1, [(40, 8, 8)]);
        var secondId = await LogSession(h, custom.Id, custom.Name, LoadModels.External, ResistanceModes.External, day2, [(40, 10, 9), (35, 8, 9)]);

        var insight = await exercises.Insight(custom.Id, "all", 0, 20, default);
        Assert.Null(insight.Estimated1RmKg);
        Assert.Null(insight.HeaviestKg);
        Assert.Null(insight.ExternalLoadPrKg);
        Assert.Null(insight.LargestSetVolumeKg);
        Assert.Null(insight.LargestSessionVolumeKg);
        Assert.Empty(insight.RepMaxes ?? []);
        Assert.Equal(35, insight.AssistanceReductionPrKg);
        Assert.Equal(10, insight.RepPr);

        var secondSession = await h.Workouts.Get(secondId, default);
        Assert.Null(secondSession.VolumeKg);
        var sets = Assert.Single(secondSession.Exercises).Sets;
        Assert.All(sets, set => Assert.Null(set.Estimated1RmKg));
        Assert.Equal("reps", sets[0].PrKind);
        Assert.True(sets[1].PrHeaviest);

        // ProgressAccumulator reports no volume, no heaviest, no e1RM, and keeps lowest assistance + repPr.
        var accumulator = new ProgressAccumulator([], day1.AddDays(-7));
        var finished = await h.Db.Workouts.Where(w => w.FinishedAt != null).ToListAsync();
        var exRows = await h.Db.SessionExercises.ToListAsync();
        var doneSets = await h.Db.Sets.Where(s => s.Done && !s.Warmup).ToListAsync();
        accumulator.Add(finished, exRows, doneSets);
        var accJson = Json.Write(accumulator.Result());
        using var accDoc = System.Text.Json.JsonDocument.Parse(accJson);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, accDoc.RootElement.GetProperty("totalVolumeKg").ValueKind);
        var entry = accDoc.RootElement.GetProperty("exercises")[0];
        Assert.Equal(System.Text.Json.JsonValueKind.Null, entry.GetProperty("volumeKg").ValueKind);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, entry.GetProperty("heaviestKg").ValueKind);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, entry.GetProperty("externalLoadPrKg").ValueKind);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, entry.GetProperty("estimatedMaxKg").ValueKind);
        Assert.Equal(35, entry.GetProperty("assistanceReductionPrKg").GetDouble());
        Assert.Equal(10, entry.GetProperty("repPr").GetInt32());

        // HistoryReadService and TrainingSummary report null external volume.
        var historyJson = Json.Write(await HistoryReadService.Get(h.Db, null, null, 20, default));
        using var historyDoc = System.Text.Json.JsonDocument.Parse(historyJson);
        Assert.All(historyDoc.RootElement.GetProperty("sessions").EnumerateArray(),
            s => Assert.Equal(System.Text.Json.JsonValueKind.Null, s.GetProperty("volumeKg").ValueKind));

        var training = await h.Workouts.TrainingSummary(DateOnly.FromDateTime(day1.AddDays(-1)), DateOnly.FromDateTime(day2.AddDays(1)), "UTC", default);
        Assert.All(training.Where(item => item.Completed), item => Assert.Null(item.ExternalVolumeKg));

        // Finish must not record an e1RM trend row in db.Progress for external assisted machines.
        var live = await h.Workouts.Start(null, "Assisted Finish", default);
        var added = await h.Workouts.Save(live.Id, new SessionInput(null, [
            new SessionExerciseInput(custom.Id, custom.Name, null,
                [new SetPrescription(8, 12, null, 90, null, null, null, Rir: "2")],
                [new SetInput(30, 8, 9, true, ResistanceMode: ResistanceModes.External)])
        ], live.Revision, null), default);
        await h.Workouts.Finish(live.Id, added.Revision, default);
        Assert.Empty(await h.Db.Progress.Where(p => p.ExerciseId == custom.Id).ToListAsync());
    }

    [Fact]
    public async Task Insight_reads_records_only_from_matching_load_model_while_keeping_all_workouts_in_history()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var exercises = new ExerciseService(h.Db);
        var custom = await exercises.Create(new CustomExerciseInput(
            "Converted Movement", "Chest", "Machine", 2.5, LoadModels.External), default);
        var day1 = new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc);
        var day2 = day1.AddDays(4);

        await LogSession(h, custom.Id, custom.Name, LoadModels.External, ResistanceModes.External, day1, [(100, 8, 8)]);
        await LogSession(h, custom.Id, custom.Name, LoadModels.RepsOnly, ResistanceModes.RepsOnly, day2, [(null, 15, 8)]);

        var row = await h.Db.CustomExercises.SingleAsync(x => x.Id == custom.Id);
        row.LoadModel = LoadModels.RepsOnly;
        await h.Db.SaveChangesAsync();

        var insight = await exercises.Insight(custom.Id, "all", 0, 20, default);
        Assert.Null(insight.Estimated1RmKg);
        Assert.Null(insight.HeaviestKg);
        Assert.Null(insight.ExternalLoadPrKg);
        Assert.Null(insight.LargestSessionVolumeKg);
        Assert.Empty(insight.RepMaxes ?? []);
        Assert.Equal(15, insight.RepPr);
        Assert.Equal(2, insight.Sessions);
        Assert.Equal(2, insight.History.Count);

        var history = await exercises.History(custom.Id, 0, 20, default);
        Assert.Equal(2, history.TotalRows);
        Assert.Equal(2, history.Rows.Count);
    }

    [Fact]
    public async Task Version_3_summaries_rebuild_to_version_4_with_load_model()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var exercises = new ExerciseService(h.Db);
        var custom = await exercises.Create(new CustomExerciseInput(
            "Chest Press", "Chest", "Machine", 2.5, LoadModels.External), default);
        await LogSession(h, custom.Id, custom.Name, LoadModels.External, ResistanceModes.External,
            new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc), [(80, 10, 8)]);

        await exercises.Insight(custom.Id, "all", 0, 20, default);
        var stored = await h.Db.ExerciseSessionSummaries.SingleAsync(x => x.ExerciseId == custom.Id);
        stored.Version = 3;
        stored.LoadModel = LoadModels.RepsOnly;
        await h.Db.SaveChangesAsync();
        h.Db.ChangeTracker.Clear();

        await exercises.Insight(custom.Id, "all", 0, 20, default);
        var rebuilt = await h.Db.ExerciseSessionSummaries.SingleAsync(x => x.ExerciseId == custom.Id);
        Assert.Equal(4, rebuilt.Version);
        Assert.Equal(LoadModels.External, rebuilt.LoadModel);
    }

    [Fact]
    public async Task Get_exercise_progress_tool_hides_old_1rm_trend_for_external_assisted_machine_without_deleting_it()
    {
        await using var h = await Harness.Create();
        var user = await h.SignIn();
        var custom = await new ExerciseService(h.Db).Create(new CustomExerciseInput(
            "Assisted Dip Machine", "Chest", "Machine", 5.0, LoadModels.External), default);
        h.Db.Progress.Add(new ExerciseProgress
        {
            UserId = user.Id,
            ExerciseId = custom.Id,
            NameKey = "",
            TrendE1rmKg = 56,
            LastE1rmKg = 56
        });
        await h.Db.SaveChangesAsync();

        var tool = new Workout.Api.Services.AI.Tools.GetExerciseProgressTool(h.Db);
        var result = await tool.ExecuteAsync(
            Workout.Api.Services.AI.Tools.AiToolArgs.Parse(System.Text.Json.JsonSerializer.Serialize(new { exercise = custom.Name })),
            new Workout.Api.Services.AI.Tools.AiToolContext("kg", new DateOnly(2026, 12, 26)),
            default);
        var json = System.Text.Json.JsonSerializer.SerializeToElement(result.Data, Json.Options);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, json.GetProperty("progression").ValueKind);

        var stored = await h.Db.Progress.SingleAsync(p => p.ExerciseId == custom.Id);
        Assert.Equal(56, stored.TrendE1rmKg);
    }
}
