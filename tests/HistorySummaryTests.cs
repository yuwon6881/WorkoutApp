using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class HistorySummaryTests
{
    [Fact]
    public async Task Cursor_is_stable_with_tied_timestamps_and_new_completions_and_summaries_match_full_views()
    {
        await using var h = await Harness.Create(); await h.SignIn();
        var time = DateTime.UtcNow.Date;
        for (var i = 0; i < 4; i++)
        {
            var workout = new WorkoutSession { UserId = h.Db.CurrentUser!.Value, Name = $"Session {i}", Active = false,
                StartedAt = time.AddHours(-1), FinishedAt = time };
            var exercise = new SessionExercise { UserId = workout.UserId, SessionId = workout.Id, NameSnapshot = "Bench" };
            h.Db.Workouts.Add(workout); h.Db.SessionExercises.Add(exercise);
            h.Db.Sets.Add(new CompletedSet { UserId = workout.UserId, SessionExerciseId = exercise.Id, Done = true, Reps = 8,
                WeightKg = i == 0 ? null : i == 1 ? 0 : 50 });
        }
        await h.Db.SaveChangesAsync();
        var beyondLast = await h.Workouts.History(999999999, 20, default);
        Assert.Equal(4, beyondLast.Total);
        Assert.Empty(beyondLast.Sessions);
        var invalidSize = await Assert.ThrowsAsync<DomainException>(() => HistoryReadService.Get(h.Db, null, null, 0, default));
        Assert.Equal("History page size must be between 1 and 100.", invalidSize.Message);

        var first = JsonNode.Parse(Json.Write(await HistoryReadService.Get(h.Db, null, null, 2, default)))!;
        foreach (var row in first["sessions"]!.AsArray())
        {
            var full = await h.Workouts.Get(Guid.Parse(row!["id"]!.ToString()), default);
            Assert.Equal(JsonNode.Parse(Json.Write(full))!["volumeKg"]?.ToJsonString(), row["volumeKg"]?.ToJsonString());
            Assert.Equal(full.CompletedSets, row["completedSets"]!.GetValue<int>());
            Assert.Empty(row["exercises"]!.AsArray());
        }
        var appended = new WorkoutSession { UserId = h.Db.CurrentUser!.Value, Active = false, Name = "New",
            StartedAt = time.AddDays(1), FinishedAt = time.AddDays(1).AddHours(1) };
        h.Db.Workouts.Add(appended); await h.Db.SaveChangesAsync();
        var next = JsonNode.Parse(Json.Write(await HistoryReadService.Get(h.Db,
            DateTime.Parse(first["nextBeforeAt"]!.ToString(), null, System.Globalization.DateTimeStyles.RoundtripKind), Guid.Parse(first["nextBeforeId"]!.ToString()), 2, default)))!;
        var ids = first["sessions"]!.AsArray().Concat(next["sessions"]!.AsArray()).Select(x => x!["id"]!.ToString()).ToList();
        Assert.Equal(4, ids.Distinct().Count());
        Assert.DoesNotContain(appended.Id.ToString(), ids);
        Assert.Null(next["nextBeforeId"]);
    }

    [Fact]
    public async Task History_pages_by_start_so_a_workout_past_month_end_stays_with_its_month()
    {
        await using var h = await Harness.Create(); await h.SignIn();
        var user = h.Db.CurrentUser!.Value;
        // Started 30 Nov 23:30 and finished 1 Dec 00:40, then a short workout on 1 Dec 00:10–00:30.
        // By finish the order is late-Nov, early-Dec... which put a November row between December
        // rows; by start December leads and November follows, one heading each.
        var lateNovember = new WorkoutSession { UserId = user, Name = "Late November", Active = false,
            StartedAt = new DateTime(2026, 11, 30, 23, 30, 0, DateTimeKind.Utc), FinishedAt = new DateTime(2026, 12, 1, 0, 40, 0, DateTimeKind.Utc) };
        var earlyDecember = new WorkoutSession { UserId = user, Name = "Early December", Active = false,
            StartedAt = new DateTime(2026, 12, 1, 0, 10, 0, DateTimeKind.Utc), FinishedAt = new DateTime(2026, 12, 1, 0, 30, 0, DateTimeKind.Utc) };
        var midNovember = new WorkoutSession { UserId = user, Name = "Mid November", Active = false,
            StartedAt = new DateTime(2026, 11, 15, 10, 0, 0, DateTimeKind.Utc), FinishedAt = new DateTime(2026, 11, 15, 11, 0, 0, DateTimeKind.Utc) };
        h.Db.Workouts.AddRange(lateNovember, earlyDecember, midNovember);
        await h.Db.SaveChangesAsync();

        var first = JsonNode.Parse(Json.Write(await HistoryReadService.Get(h.Db, null, null, 2, default)))!;
        var next = JsonNode.Parse(Json.Write(await HistoryReadService.Get(h.Db,
            DateTime.Parse(first["nextBeforeAt"]!.ToString(), null, System.Globalization.DateTimeStyles.RoundtripKind), Guid.Parse(first["nextBeforeId"]!.ToString()), 2, default)))!;
        var names = first["sessions"]!.AsArray().Concat(next["sessions"]!.AsArray()).Select(x => x!["name"]!.ToString()).ToList();
        Assert.Equal(["Early December", "Late November", "Mid November"], names);

        Assert.Equal(["Early December", "Late November", "Mid November"], (await h.Workouts.History(0, 10, default)).Sessions.Select(x => x.Name));
        var cursorFirst = await h.Workouts.HistoryCursor(null, null, 1, default);
        var cursorNext = await h.Workouts.HistoryCursor(cursorFirst.NextBeforeAt, cursorFirst.NextBeforeId, 10, default);
        Assert.Equal(["Early December", "Late November", "Mid November"], cursorFirst.Sessions.Concat(cursorNext.Sessions).Select(x => x.Name));
    }

    [Fact]
    public async Task History_volume_ignores_timed_sets_and_stale_system_load_on_reps_only_rows()
    {
        await using var h = await Harness.Create(); await h.SignIn();
        var user = h.Db.CurrentUser!.Value;
        var finished = DateTime.UtcNow;
        var workout = new WorkoutSession { UserId = user, Name = "Mixed workout",
            Active = false, StartedAt = finished.AddMinutes(-30), FinishedAt = finished };
        var lift = new SessionExercise { UserId = user, SessionId = workout.Id, NameSnapshot = "Lift" };
        var repsOnly = new SessionExercise { UserId = user, SessionId = workout.Id, Position = 1,
            NameSnapshot = "Crunch", LoadModel = LoadModels.RepsOnly };
        h.Db.Workouts.Add(workout);
        h.Db.SessionExercises.AddRange(lift, repsOnly);
        h.Db.Sets.AddRange(
            new CompletedSet { UserId = user, SessionExerciseId = lift.Id, Done = true, Reps = 5, WeightKg = 40 },
            new CompletedSet { UserId = user, SessionExerciseId = lift.Id, Done = true, Position = 1,
                Reps = 6, WeightKg = 25, DurationSeconds = 45 },
            new CompletedSet { UserId = user, SessionExerciseId = repsOnly.Id, Done = true, Reps = 10, SystemLoadKg = 30 });
        await h.Db.SaveChangesAsync();

        var row = JsonNode.Parse(Json.Write(await HistoryReadService.Get(h.Db, null, null, 10, default)))!["sessions"]![0]!;
        var full = await h.Workouts.Get(workout.Id, default);
        Assert.Equal(200, full.VolumeKg);
        Assert.Equal(full.VolumeKg, row["volumeKg"]!.GetValue<double>());
        Assert.Null(full.SystemVolumeKg);
        Assert.Null(row["systemVolumeKg"]);
        Assert.Equal(3, row["completedSets"]!.GetValue<int>());
    }

    [Fact]
    public async Task Derived_records_cannot_be_written_to_another_account()
    {
        await using var h = await Harness.Create(); await h.SignIn();
        var other = await h.CreateUser("Other");
        h.Db.TrainingReadModels.Add(new TrainingReadModel { UserId = other.Id, Kind = "progress", Json = "{}" });
        await Assert.ThrowsAsync<InvalidOperationException>(() => h.Db.SaveChangesAsync());
    }
}
