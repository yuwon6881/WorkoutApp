using System.Text.Json;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class TimedSetTests
{
    [Fact]
    public async Task Timed_exercise_starts_without_rep_prefill_or_rep_suggestion()
    {
        var harness = await Ready();
        await using var _ = harness;
        var session = await harness.Workouts.Start(await CreateTemplate(harness), null, default);

        var exercise = Assert.Single(session.Exercises);
        Assert.Equal(TrackingModes.Duration, exercise.TrackingMode);
        Assert.All(exercise.Sets, set =>
        {
            Assert.Null(set.Reps);
            Assert.Null(set.DurationSeconds);
            Assert.Null(set.Suggestion);
        });
        Assert.Null(exercise.Progression);
    }

    [Fact]
    public async Task Watch_logs_a_timed_set_with_seconds_and_no_reps()
    {
        var harness = await Ready();
        await using var _ = harness;
        var session = await harness.Workouts.Start(await CreateTemplate(harness), null, default);
        var set = session.Exercises.Single().Sets[0];

        using var patch = JsonDocument.Parse($$"""
            {"revision":{{session.Revision}},"mutationId":"{{Guid.NewGuid()}}","durationSeconds":45,"done":true}
            """);
        var saved = await harness.Workouts.PatchSet(session.Id, set.Id, WatchWorkoutAccess.SetPatch(patch.RootElement.Clone()), default);

        var logged = saved.Exercises.Single().Sets.Single(row => row.Id == set.Id);
        Assert.True(logged.Done);
        Assert.Equal(45, logged.DurationSeconds);
        Assert.Null(logged.Reps);
    }

    [Theory]
    [InlineData("\"done\":true")]
    [InlineData("\"durationSeconds\":0")]
    [InlineData("\"durationSeconds\":7201")]
    public async Task Set_patch_rejects_a_completed_set_without_reps_or_time_and_out_of_range_time(string fields)
    {
        var harness = await Ready();
        await using var _ = harness;
        var session = await harness.Workouts.Start(await CreateTemplate(harness), null, default);
        var set = session.Exercises.Single().Sets[0];

        using var patch = JsonDocument.Parse($$"""
            {"revision":{{session.Revision}},"mutationId":"{{Guid.NewGuid()}}",{{fields}}}
            """);
        var failure = await Assert.ThrowsAsync<DomainException>(() => harness.Workouts.PatchSet(session.Id, set.Id, patch.RootElement.Clone(), default));
        Assert.Equal(400, failure.Status);
    }

    [Fact]
    public async Task Weighted_timed_sets_finish_without_volume_or_strength_records()
    {
        var harness = await Ready();
        await using var _ = harness;
        var session = await harness.Workouts.Start(await CreateTemplate(harness), null, default);
        foreach (var set in session.Exercises.Single().Sets)
        {
            var current = await harness.Workouts.Get(session.Id, default);
            using var patch = JsonDocument.Parse($$"""
                {"revision":{{current.Revision}},"mutationId":"{{Guid.NewGuid()}}","weightKg":20,"durationSeconds":60,"done":true}
                """);
            await harness.Workouts.PatchSet(session.Id, set.Id, patch.RootElement.Clone(), default);
        }

        var latest = await harness.Workouts.Get(session.Id, default);
        var finished = await harness.Workouts.Finish(session.Id, latest.Revision, default);

        Assert.Null(finished.VolumeKg);
        var exercise = finished.Exercises.Single();
        Assert.False(exercise.IsPr);
        Assert.All(exercise.Sets, set => Assert.Equal(60, set.DurationSeconds));
    }

    [Fact]
    public async Task Swapping_to_a_timed_exercise_clears_effort_so_the_hold_can_be_logged()
    {
        await using var h = await Ready();
        await h.Seed(new SeedExercise("row", "Row", "Back", "Machine", null));
        var row = await h.ExerciseId("row");
        var plank = await h.ExerciseId("plank");
        var template = await h.Templates.Create(Harness.Template("Strength", Harness.Exercise(row, "Row", Harness.Set(8, 10))), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        var exercise = Assert.Single(session.Exercises);
        var set = Assert.Single(exercise.Sets);
        using var effort = JsonDocument.Parse($$"""
            {"revision":{{session.Revision}},"rpe":8,"rir":"2"}
            """);
        session = await h.Workouts.PatchSet(session.Id, set.Id, effort.RootElement, default);
        session = await h.Workouts.Swap(session.Id, new SessionSubstitutionInput(exercise.Id, plank, "Plank", session.Revision, null), default);

        var swapped = Assert.Single(Assert.Single(session.Exercises).Sets);
        Assert.Null(swapped.Reps);
        Assert.Null(swapped.Rpe);
        Assert.Null(swapped.Rir);
        using var log = JsonDocument.Parse($$"""
            {"revision":{{session.Revision}},"durationSeconds":7200,"done":true}
            """);
        var logged = await h.Workouts.PatchSet(session.Id, swapped.Id, log.RootElement, default);
        Assert.True(Assert.Single(Assert.Single(logged.Exercises).Sets).Done);
    }

    [Fact]
    public async Task Timed_prescriptions_allow_two_hours_through_template_and_active_save()
    {
        await using var h = await Ready();
        var plank = await h.ExerciseId("plank");
        var template = await h.Templates.Create(Harness.Template("Core", Harness.Exercise(plank, "Plank", Harness.Set(7200, 7200, null))),
            null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        var exercise = Assert.Single(session.Exercises);
        var set = Assert.Single(exercise.Sets);
        var saved = await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(plank, "Plank", null, exercise.Prescription, [new SetInput(null, null, null, false, Id: set.Id)],
                Id: exercise.Id)], session.Revision, null), default);
        Assert.Equal(7200, Assert.Single(Assert.Single(saved.Exercises).Prescription).RepMin);
        Assert.Throws<DomainException>(() => Validation.Prescriptions([Harness.Set(7201, 7201, null)], timed: true));
        Assert.Throws<DomainException>(() => Validation.Prescriptions([Harness.Set(1001, 1001)]));
    }

    private static async Task<Harness> Ready()
    {
        var harness = await Harness.Create();
        await harness.SignIn();
        await harness.Seed(new SeedExercise("plank", "Plank", "Abs", "Bodyweight", null, TrackingMode: TrackingModes.Duration));
        return harness;
    }

    private static async Task<Guid> CreateTemplate(Harness harness)
    {
        var exerciseId = await harness.ExerciseId("plank");
        var template = await harness.Templates.Create(
            Harness.Template("Core", Harness.Exercise(exerciseId, "Plank", Harness.Set(8, 10), Harness.Set(8, 10))),
            null, 1, 0, default);
        return template.Id;
    }
}
