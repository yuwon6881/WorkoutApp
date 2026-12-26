using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Workout.Api.Data;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class TechniqueReadModelTests
{
    [Fact]
    public async Task Old_record_snapshots_are_rebuilt_even_without_a_new_history_mutation()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var (session, exercise, set) = await TechniqueSession(h);
        var generation = await h.Db.ResourceGenerations.AsNoTracking().SingleAsync();
        h.Db.TrainingReadModels.AddRange(
            new TrainingReadModel
            {
                UserId = h.Db.CurrentUser!.Value, Kind = "pr-baseline", SourceId = Guid.Empty,
                Version = 1, Generation = generation.History,
                Json = Json.Write(new WorkoutPrBaseline([new(Guid.Empty, "Curl", 999)], [],
                    session.FinishedAt, session.StartedAt, generation.History))
            },
            new TrainingReadModel
            {
                UserId = h.Db.CurrentUser!.Value, Kind = "pr-session", SourceId = session.Id,
                Version = 1, Generation = generation.History,
                Json = Json.Write(new WorkoutSessionPrSummary(1,
                    [new(exercise.Id, true, 999, "both", 30)], [new(set.Id, true, 999, "both", 30)]))
            });
        await h.Db.SaveChangesAsync();

        // Reads happen in a fresh request context, with no fixture-owned snapshots tracked.
        h.Db.ChangeTracker.Clear();

        var result = await WorkoutPrReadService.Get(h.Db, [session], default);

        Assert.Empty(result.Bests);
        Assert.Equal(0, result.SessionPrCounts.GetValueOrDefault(session.Id));
        Assert.False(result.SetPrs.GetValueOrDefault(set.Id).IsPr);
    }

    [Fact]
    public async Task Old_progress_snapshots_are_rebuilt_with_technique_volume_and_no_strength_record()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await TechniqueSession(h);
        var generation = await h.Db.ResourceGenerations.AsNoTracking().SingleAsync();
        h.Db.TrainingReadModels.Add(new TrainingReadModel
        {
            UserId = h.Db.CurrentUser!.Value, Kind = "progress", SourceId = Guid.Empty,
            Version = 1, Generation = generation.Progress,
            Json = Json.Write(new { Date = DateTime.UtcNow.ToString("yyyy-MM-dd"), Value = new { workingSets = 999 } })
        });
        await h.Db.SaveChangesAsync();
        h.Db.ChangeTracker.Clear();
        using var cache = new MemoryCache(new MemoryCacheOptions());

        var result = JsonSerializer.SerializeToElement(await ProgressReadService.Get(h.Db, cache, default), Json.Options);

        Assert.Equal(1, result.GetProperty("workingSets").GetInt32());
        Assert.Equal(1500, result.GetProperty("totalVolumeKg").GetDouble());
        Assert.Equal(JsonValueKind.Null, result.GetProperty("exercises")[0].GetProperty("heaviestKg").ValueKind);
    }

    [Fact]
    public async Task Stored_pr_records_rebuild_when_negated_technique_sets_now_count_as_strength()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench Press", "Chest", "Barbell", null, 2.5, Workout.Api.Domain.LoadModels.External));
        var benchId = await h.ExerciseId("bench");
        var partialsPlan = Harness.Set(8, 10) with { Notes = "Partials" };
        var negatedPlan = Harness.Set(8, 10) with { Notes = "Full ROM, no partials" };
        var oldTemplate = await h.Templates.Create(Harness.Template("Old", Harness.Exercise(benchId, "Bench Press", partialsPlan)), null, 1, 0, default);
        var newTemplate = await h.Templates.Create(Harness.Template("New", Harness.Exercise(benchId, "Bench Press", negatedPlan)), null, 1, 0, default);

        async Task<Guid> FinishOne(Guid templateId, double weightKg)
        {
            var s = await h.Workouts.Start(templateId, null, default);
            var ex = Assert.Single(s.Exercises);
            var saved = await h.Workouts.Save(s.Id, new SessionInput(null, [
                new SessionExerciseInput(ex.ExerciseId, ex.Name, ex.Note, ex.Prescription,
                    [new SetInput(weightKg, 8, 8, true, Id: ex.Sets[0].Id)], Id: ex.Id)
            ], s.Revision, null), default);
            var done = await h.Workouts.Finish(s.Id, saved.Revision, default);
            return done.Id;
        }

        // Finish 60 kg and 100 kg while stored as "Partials" so PR read models are populated the old way.
        await FinishOne(oldTemplate.Id, 60);
        var heavyId = await FinishOne(oldTemplate.Id, 100);
        await h.Workouts.Get(heavyId, default);

        // Rewrite stored note to "Full ROM, no partials" and mark existing PR rows as Version 10
        // without bumping ResourceGenerations.History, matching a deployed code upgrade.
        var negatedJson = Json.Write(new[] { negatedPlan });
        await h.Db.Database.ExecuteSqlInterpolatedAsync($"UPDATE \"SessionExercises\" SET \"PrescriptionJson\" = {negatedJson}");
        await h.Db.Database.ExecuteSqlRawAsync("UPDATE \"TrainingReadModels\" SET \"Version\" = 10 WHERE \"Kind\" LIKE 'pr-%'");
        h.Db.ChangeTracker.Clear();

        await FinishOne(newTemplate.Id, 80);
        var eightyFiveId = await FinishOne(newTemplate.Id, 85);
        var eightyFive = await h.Workouts.Get(eightyFiveId, default);
        Assert.False(Assert.Single(Assert.Single(eightyFive.Exercises).Sets).IsPr);
    }

    private static async Task<(WorkoutSession Session, SessionExercise Exercise, CompletedSet Set)> TechniqueSession(Harness h)
    {
        var user = h.Db.CurrentUser!.Value;
        var finished = DateTime.UtcNow.AddDays(-1);
        var session = new WorkoutSession
        {
            UserId = user, Active = false, Name = "Technique session",
            StartedAt = finished.AddMinutes(-30), FinishedAt = finished
        };
        var exercise = new SessionExercise
        {
            UserId = user, SessionId = session.Id, NameSnapshot = "Curl",
            PrescriptionJson = Json.Write(new[] { Harness.Set(8, 10) with { Notes = "Lengthened partials" } })
        };
        var set = new CompletedSet
        {
            UserId = user, SessionExerciseId = exercise.Id, Position = 0, Done = true,
            WeightKg = 50, Reps = 30, Rpe = 10
        };
        h.Db.Workouts.Add(session);
        h.Db.SessionExercises.Add(exercise);
        h.Db.Sets.Add(set);
        await h.Db.SaveChangesAsync();
        return (session, exercise, set);
    }
}
