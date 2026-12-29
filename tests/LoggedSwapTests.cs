using Microsoft.EntityFrameworkCore;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// Swapping an exercise whose sets are logged: they go only when the lifter was shown each of them.
public sealed class LoggedSwapTests
{
    [Fact]
    public async Task A_confirmed_swap_clears_that_exercises_sets_and_leaves_the_rest_of_the_workout_alone()
    {
        await using var h = await Harness.Create();
        var (incline, session) = await Superset(h);
        var bench = session.Exercises[0]; var row = session.Exercises[1];
        // Last time's incline press decides what the replacement starts at.
        var resting = await h.Workouts.MutateRest(session.Id, new WorkoutRestMutationInput(session.Revision, Guid.NewGuid(), "start", 120, Guid.NewGuid().ToString()), default);

        var swapped = await h.Workouts.Swap(session.Id, Swap(bench, incline, resting.Revision, Logged(bench)), default);

        var replacement = swapped.Exercises[0];
        Assert.Equal(incline, replacement.ExerciseId);
        Assert.Equal(bench.Id, replacement.Id);
        Assert.Equal(bench.Sets.Select(set => set.Id), replacement.Sets.Select(set => set.Id));
        Assert.All(replacement.Sets, set => Assert.False(set.Done));
        Assert.All(replacement.Sets.Where(set => !set.Warmup), set => { Assert.Equal(30, set.WeightKg); Assert.NotEqual(6, set.Reps); });
        Assert.Equal(bench.SequenceGroup, replacement.SequenceGroup);
        Assert.Equal(row.Sets.Select(set => (set.WeightKg, set.Reps, set.Done)), swapped.Exercises[1].Sets.Select(set => (set.WeightKg, set.Reps, set.Done)));
        // The rest is time already running, not something the lost set owns.
        Assert.Equal(resting.Rest!.Generation, swapped.Rest!.Generation);

        // Nothing of the bench press reaches history: an exercise without a logged set is left out of the finish.
        var saved = await h.Workouts.Finish(session.Id, swapped.Revision, default);
        Assert.Equal("Row", Assert.Single(saved.Exercises).Name);
        Assert.Empty(await h.Db.Progress.AsNoTracking().Where(item => item.ExerciseId == bench.ExerciseId).ToListAsync());
    }

    [Fact]
    public async Task A_set_logged_after_the_lifter_was_asked_stops_the_swap()
    {
        await using var h = await Harness.Create();
        var (incline, session) = await Superset(h);
        var bench = session.Exercises[0];
        var shown = Logged(bench).Take(1).ToList();

        var unseen = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Swap(session.Id, Swap(bench, incline, session.Revision, shown), default));
        Assert.Equal(409, unseen.Status);
        Assert.Contains("Another set of this exercise was logged", unseen.Message);
        // An app from before the question existed sends no list.
        var older = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Swap(session.Id, Swap(bench, incline, session.Revision, null), default));
        Assert.Contains("Cannot swap an exercise after completing sets", older.Message);

        h.Db.ChangeTracker.Clear();
        var open = (await h.Workouts.Active(default))!;
        Assert.Equal(bench.Name, open.Exercises[0].Name);
        Assert.Equal(Logged(bench), Logged(open.Exercises[0]));
    }

    [Fact]
    public async Task Repeating_a_confirmed_swap_changes_nothing_and_undoing_it_does_not_bring_the_sets_back()
    {
        await using var h = await Harness.Create();
        var (incline, session) = await Superset(h);
        var bench = session.Exercises[0];
        var input = Swap(bench, incline, session.Revision, Logged(bench)) with { IdempotencyId = Guid.NewGuid() };

        var swapped = await h.Workouts.Swap(session.Id, input, default);
        Assert.Equal(swapped.Revision, (await h.Workouts.Swap(session.Id, input, default)).Revision);
        Assert.True(swapped.Exercises[0].CanRestore);

        var restored = await h.Workouts.RestoreExercise(session.Id, new SessionExerciseRestoreInput(bench.Id, swapped.Revision), default);
        Assert.Equal(bench.Name, restored.Exercises[0].Name);
        Assert.All(restored.Exercises[0].Sets, set => Assert.False(set.Done));
    }

    [Fact]
    public async Task Swapping_a_timed_hold_for_a_counted_movement_leaves_no_seconds_behind()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("plank", "Plank", "Abs", "Bodyweight", null, TrackingMode: TrackingModes.Duration),
            new SeedExercise("crunch", "Crunch", "Abs", "Bodyweight", null));
        var plank = await h.ExerciseId("plank"); var crunch = await h.ExerciseId("crunch");
        var template = await h.Templates.Create(Harness.Template("Core", Harness.Exercise(plank, "Plank", Harness.Set(8, 10))), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        var held = session.Exercises.Single();
        var logged = await h.Workouts.Save(session.Id, new SessionInput(null, [new SessionExerciseInput(plank, held.Name, held.Note, held.Prescription,
            [new SetInput(null, null, null, true, Id: held.Sets[0].Id, DurationSeconds: 45)], Id: held.Id)], session.Revision, null), default);

        var swapped = await h.Workouts.Swap(session.Id, Swap(logged.Exercises[0], crunch, logged.Revision, Logged(logged.Exercises[0])), default);

        var set = Assert.Single(swapped.Exercises[0].Sets);
        Assert.False(set.Done);
        Assert.Null(set.DurationSeconds);
    }

    private static SessionSubstitutionInput Swap(SessionExerciseView exercise, Guid replacement, int revision, List<Guid>? remove)
        => new(exercise.Id, replacement, "Incline press", revision, null, remove);

    private static List<Guid> Logged(SessionExerciseView exercise) => exercise.Sets.Where(set => set.Done).Select(set => set.Id).ToList();

    /// A bench press and a row done as a superset, all of both logged: a warm-up and two sets each.
    private static async Task<(Guid Incline, SessionView Session)> Superset(Harness h)
    {
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null), new SeedExercise("incline", "Incline press", "Chest", "Barbell", null),
            new SeedExercise("row", "Row", "Back", "Barbell", null));
        var bench = await h.ExerciseId("bench"); var incline = await h.ExerciseId("incline"); var row = await h.ExerciseId("row");
        SetPrescription[] sets = [Harness.Set(5, 5) with { Warmup = true }, Harness.Set(8, 10), Harness.Set(8, 10)];
        var earlier = await h.Templates.Create(Harness.Template("Earlier", Harness.Exercise(incline, "Incline press", sets)), null, 1, 0, default);
        var before = await Log(h, await h.Workouts.Start(earlier.Id, null, default), 30, 8);
        await h.Workouts.Finish(before.Id, before.Revision, default);
        var template = await h.Templates.Create(Harness.Template("Push", Harness.Exercise(bench, "Bench press", sets) with { SequenceGroup = "A1" },
            Harness.Exercise(row, "Row", sets) with { SequenceGroup = "A2" }), null, 1, 1, default);
        return (incline, await Log(h, await h.Workouts.Start(template.Id, null, default), 60, 6));
    }

    private static Task<SessionView> Log(Harness h, SessionView session, double weight, int reps)
        => h.Workouts.Save(session.Id, new SessionInput(null, session.Exercises.Select(exercise => new SessionExerciseInput(exercise.ExerciseId, exercise.Name,
            exercise.Note, exercise.Prescription, exercise.Sets.Select(set => new SetInput(weight, reps, 8, true, set.Warmup, Id: set.Id)).ToList(),
            exercise.SequenceGroup, Id: exercise.Id)).ToList(), session.Revision, Guid.NewGuid()), default);
}
