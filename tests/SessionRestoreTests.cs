using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// Restore default (one exercise) and Restore program defaults (the whole workout) put the plan
/// back while keeping every logged set.
public sealed class SessionRestoreTests
{
    private static SetPrescription Warmup() => Harness.Set(5, 5, null) with { Warmup = true };

    private static SessionExerciseInput Input(SessionExerciseView exercise, List<SetPrescription> prescription, List<SetInput> sets)
        => new(exercise.ExerciseId, exercise.Name, exercise.Note, prescription, sets, exercise.SequenceGroup, exercise.Substitutions,
            exercise.LoadModel, exercise.Id, exercise.SourceTemplateExerciseId, exercise.SourceSlotKey, exercise.SourcePhaseId);

    private static SetInput Keep(SetView set, bool? done = null, bool? warmup = null, int? reps = null)
        => new(set.WeightKg, reps ?? set.Reps, set.Rpe, done ?? set.Done, warmup ?? set.Warmup, set.ResistanceMode, set.Id);

    [Fact]
    public void Plan_restore_keeps_logged_sets_resets_unlogged_ones_and_drops_unlogged_extras()
    {
        var baseline = new SessionExerciseBaseline(null, "Bench", "", Json.Write(new List<SetPrescription> { Warmup(), Harness.Set(8, 10) }),
            "", "[]", LoadModels.External, "", [
                new BaselineSetSnapshot(0, null, null, 5, null, true, "", ResistanceModes.Bodyweight, null),
                new BaselineSetSnapshot(1, 1, 60, 8, null, false, "{}", ResistanceModes.External, null)
            ]);
        var logged = new CompletedSet { Position = 0, Done = true, WeightKg = 40, Reps = 10, Rpe = 7, Warmup = false };
        var edited = new CompletedSet { Position = 1, Done = false, WeightKg = 80, Reps = 3 };
        var extraLogged = new CompletedSet { Position = 2, Done = true, WeightKg = 70, Reps = 6 };
        var extraEmpty = new CompletedSet { Position = 3, Done = false };

        Assert.True(SessionPlanRestore.PlanDiffers(baseline, Json.Write(new List<SetPrescription> { Harness.Set(8, 10), Harness.Set(8, 10) }),
            [logged, edited]));
        var result = SessionPlanRestore.Apply(baseline, [logged, edited, extraLogged, extraEmpty]);
        var rows = SessionPlanRestore.ApplyTo(result, Guid.NewGuid(), Guid.NewGuid(), _ => { });

        Assert.Equal([edited, extraEmpty], result.Removed);
        Assert.Equal(2, result.Prescription.Count);
        Assert.All(result.Prescription, plan => Assert.False(plan.Warmup));
        Assert.Equal([logged, extraLogged], rows);
        Assert.False(logged.Warmup);
        Assert.Equal((40d, 10, (double?)7), (logged.WeightKg!.Value, logged.Reps!.Value, logged.Rpe));
        Assert.Equal([1, 2], rows.Select(row => row.WorkingSetOrdinal));
        Assert.False(SessionPlanRestore.PlanDiffers(baseline, Json.Write(result.Prescription), rows));
    }

    [Fact]
    public void Plan_restore_returns_an_unlogged_set_to_its_starting_reserve()
    {
        // "5+" cannot be read back from an RPE, so the snapshot keeps the reserve the set started with.
        var baseline = new SessionExerciseBaseline(null, "Bench", "", Json.Write(new List<SetPrescription> { Harness.Set(8, 10) }),
            "", "[]", LoadModels.External, "", [new BaselineSetSnapshot(0, 1, 60, 8, null, false, "{}", ResistanceModes.External, null, "5+")]);
        var edited = new CompletedSet { Position = 0, Done = false, WeightKg = 80, Reps = 3, Rir = "0", Rpe = 10 };

        var result = SessionPlanRestore.Apply(baseline, [edited]);
        var rows = SessionPlanRestore.ApplyTo(result, Guid.NewGuid(), Guid.NewGuid(), _ => { });

        Assert.Equal("5+", edited.Rir);
        Assert.Null(edited.Rpe);
        Assert.False(SessionPlanRestore.PlanDiffers(baseline, Json.Write(result.Prescription), rows));
    }

    [Fact]
    public void A_snapshot_from_before_reserves_were_kept_reads_as_none()
        => Assert.Null(Json.Read<BaselineSetSnapshot>("""{"position":0,"workingSetOrdinal":1,"weightKg":60,"reps":8,"rpe":null,"warmup":false,"suggestionJson":"","resistanceMode":"external","systemLoadKg":null}""")!.Rir);

    [Fact]
    public void Plan_restore_does_not_reinsert_a_removed_warmup_before_a_logged_working_set()
    {
        var baseline = new SessionExerciseBaseline(null, "Bench", "", Json.Write(new List<SetPrescription> { Warmup(), Harness.Set(8, 10) }),
            "", "[]", LoadModels.External, "", [
                new BaselineSetSnapshot(0, null, null, 5, null, true, "", ResistanceModes.Bodyweight, null),
                new BaselineSetSnapshot(1, 1, 60, 8, null, false, "{}", ResistanceModes.External, null)
            ]);
        // The warm-up was removed and the working set logged, so one row is left.
        var logged = new CompletedSet { Position = 0, Done = true, WeightKg = 82.5, Reps = 6, Rpe = 8, Warmup = false };

        var result = SessionPlanRestore.Apply(baseline, [logged]);
        var created = new List<CompletedSet>();
        var rows = SessionPlanRestore.ApplyTo(result, Guid.NewGuid(), Guid.NewGuid(), created.Add);

        Assert.Empty(created);
        Assert.Single(rows);
        Assert.Same(logged, rows[0]);
        Assert.False(logged.Warmup);
        Assert.True(logged.Done);
        Assert.Equal((82.5, 6, 8d), (logged.WeightKg!.Value, logged.Reps!.Value, logged.Rpe!.Value));
        Assert.Equal([1], rows.Select(row => row.WorkingSetOrdinal));
        Assert.Single(result.Prescription);
        Assert.False(result.Prescription[0].Warmup);
        Assert.False(SessionPlanRestore.PlanDiffers(baseline, Json.Write(result.Prescription), rows));
    }

    [Fact]
    public void Plan_restore_brings_back_a_removed_warmup_when_nothing_is_logged()
    {
        var baseline = new SessionExerciseBaseline(null, "Bench", "", Json.Write(new List<SetPrescription> { Warmup(), Harness.Set(8, 10) }),
            "", "[]", LoadModels.External, "", [
                new BaselineSetSnapshot(0, null, null, 5, null, true, "", ResistanceModes.Bodyweight, null),
                new BaselineSetSnapshot(1, 1, 60, 8, null, false, "{}", ResistanceModes.External, null)
            ]);
        var working = new CompletedSet { Position = 0, Done = false, WeightKg = 65, Reps = 8, Warmup = false };

        var result = SessionPlanRestore.Apply(baseline, [working]);
        var created = new List<CompletedSet>();
        var rows = SessionPlanRestore.ApplyTo(result, Guid.NewGuid(), Guid.NewGuid(), created.Add);

        Assert.Equal(2, rows.Count);
        var restored = Assert.Single(created);
        Assert.Same(restored, rows[0]);
        Assert.Same(working, rows[1]);
        Assert.True(restored.Warmup);
        Assert.False(restored.Done);
        Assert.Equal([null, 1], rows.Select(row => row.WorkingSetOrdinal));
        Assert.Equal([true, false], result.Prescription.Select(plan => plan.Warmup));
        Assert.False(SessionPlanRestore.PlanDiffers(baseline, Json.Write(result.Prescription), rows));
    }

    [Fact]
    public void Plan_restore_aligns_logged_sets_to_earliest_matching_planned_slot_and_is_idempotent()
    {
        var baseline = new SessionExerciseBaseline(null, "Bench", "", Json.Write(new List<SetPrescription> { Harness.Set(5, 5), Harness.Set(6, 6) }),
            "", "[]", LoadModels.External, "", [
                new BaselineSetSnapshot(0, 1, 100, 5, null, false, "{}", ResistanceModes.External, null),
                new BaselineSetSnapshot(1, 2, 90, 6, null, false, "{}", ResistanceModes.External, null)
            ]);
        // Set 1 was turned into a warm-up and logged, then set 2 was logged as a working set.
        var loggedWarmup = new CompletedSet { Position = 0, Done = true, WeightKg = 60, Reps = 5, Warmup = true };
        var loggedWorking = new CompletedSet { Position = 1, Done = true, WeightKg = 100, Reps = 5, Warmup = false };

        var result = SessionPlanRestore.Apply(baseline, [loggedWarmup, loggedWorking]);
        var created = new List<CompletedSet>();
        var rows = SessionPlanRestore.ApplyTo(result, Guid.NewGuid(), Guid.NewGuid(), created.Add);

        Assert.Equal(3, rows.Count);
        Assert.Same(loggedWarmup, rows[0]);
        Assert.Same(loggedWorking, rows[1]);
        var open = Assert.Single(created);
        Assert.Same(open, rows[2]);
        Assert.False(open.Done);
        Assert.False(open.Warmup);
        Assert.Equal([null, 1, 2], rows.Select(row => row.WorkingSetOrdinal));
        Assert.Equal([true, false, false], result.Prescription.Select(plan => plan.Warmup));
        Assert.Equal([5, 6], result.Prescription.Where(plan => !plan.Warmup).Select(plan => plan.RepMin!.Value));
        Assert.False(SessionPlanRestore.PlanDiffers(baseline, Json.Write(result.Prescription), rows));

        var second = SessionPlanRestore.Apply(baseline, rows);
        Assert.Empty(second.Removed);
        Assert.All(second.Sets, step => Assert.NotNull(step.Existing));
        Assert.Equal(result.Prescription.Select(plan => (plan.Warmup, plan.RepMin)), second.Prescription.Select(plan => (plan.Warmup, plan.RepMin)));
    }

    [Fact]
    public void Plan_restore_places_a_created_working_set_after_the_last_logged_set()
    {
        var baseline = new SessionExerciseBaseline(null, "Bench", "", Json.Write(new List<SetPrescription> { Harness.Set(5, 5), Harness.Set(6, 6) }),
            "", "[]", LoadModels.External, "", [
                new BaselineSetSnapshot(0, 1, 100, 5, null, false, "{}", ResistanceModes.External, null),
                new BaselineSetSnapshot(1, 2, 90, 6, null, false, "{}", ResistanceModes.External, null)
            ]);
        // Set 1 was turned into a warm-up and logged; set 2 was removed.
        var loggedWarmup = new CompletedSet { Position = 0, Done = true, WeightKg = 60, Reps = 5, Warmup = true };

        var result = SessionPlanRestore.Apply(baseline, [loggedWarmup]);
        var created = new List<CompletedSet>();
        var rows = SessionPlanRestore.ApplyTo(result, Guid.NewGuid(), Guid.NewGuid(), created.Add);

        Assert.Equal(3, rows.Count);
        Assert.Same(loggedWarmup, rows[0]);
        Assert.Equal(2, created.Count);
        Assert.Same(created[0], rows[1]);
        Assert.Same(created[1], rows[2]);
        Assert.All(created, row =>
        {
            Assert.False(row.Done);
            Assert.False(row.Warmup);
        });
        Assert.Equal([100d, 90d], created.Select(row => row.WeightKg!.Value));
        Assert.Equal([null, 1, 2], rows.Select(row => row.WorkingSetOrdinal));
        Assert.Equal([true, false, false], result.Prescription.Select(plan => plan.Warmup));
        Assert.Equal([5, 6], result.Prescription.Where(plan => !plan.Warmup).Select(plan => plan.RepMin!.Value));
        Assert.False(SessionPlanRestore.PlanDiffers(baseline, Json.Write(result.Prescription), rows));
    }

    [Fact]
    public async Task Saving_a_promoted_warmup_renumbers_all_working_sets_in_order()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench", "Chest", "Barbell", null));
        var bench = await h.ExerciseId("bench");
        var work = Harness.Set(8, 10);
        var template = await h.Templates.Create(Harness.Template("Push", Harness.Exercise(bench, "Bench", Warmup(), work, work)), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        var exercise = Assert.Single(session.Exercises);

        var saved = await h.Workouts.Save(session.Id, new SessionInput(null, [Input(exercise, [work, work, work],
            [Keep(exercise.Sets[0], warmup: false), Keep(exercise.Sets[1]), Keep(exercise.Sets[2])])], session.Revision, null), default);

        var sets = Assert.Single(saved.Exercises).Sets;
        Assert.Equal(exercise.Sets.Select(set => set.Id), sets.Select(set => set.Id));
        Assert.Equal([1, 2, 3], sets.Select(set => set.WorkingSetOrdinal));
    }

    [Fact]
    public async Task Restore_default_returns_the_plan_and_keeps_logged_sets()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Barbell bench press", "Chest", "Barbell", null));
        var bench = await h.ExerciseId("bench");
        var template = await h.Templates.Create(Harness.Template("Push",
            Harness.Exercise(bench, "Barbell bench press", Warmup(), Harness.Set(8, 10), Harness.Set(8, 10))), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        var planned = session.Exercises.Single();
        Assert.False(planned.CanRestore);

        // The lifter logs the warm-up, turns the last set into myo-reps, and adds a set.
        var prescription = planned.Prescription.ToList();
        prescription[2] = prescription[2] with { Notes = "Myo-reps" };
        prescription.Add(prescription[1]);
        var edited = await h.Workouts.Save(session.Id, new SessionInput(null, [Input(planned, prescription, [
            Keep(planned.Sets[0], done: true, reps: 6), Keep(planned.Sets[1]), Keep(planned.Sets[2]),
            new SetInput(null, null, null, false)])], session.Revision, null), default);
        var changed = edited.Exercises.Single();
        Assert.True(changed.CanRestore);

        var restored = await h.Workouts.RestoreExercise(session.Id, new SessionExerciseRestoreInput(changed.Id, edited.Revision, Guid.NewGuid()), default);
        var exercise = restored.Exercises.Single();
        Assert.False(exercise.CanRestore);
        Assert.Equal(3, exercise.Sets.Count);
        Assert.Null(exercise.Prescription[2].Notes);
        Assert.True(exercise.Sets[0].Done);
        Assert.Equal(6, exercise.Sets[0].Reps);

        // Nothing left to restore: a repeated tap changes nothing.
        var again = await h.Workouts.RestoreExercise(session.Id, new SessionExerciseRestoreInput(exercise.Id, restored.Revision, Guid.NewGuid()), default);
        Assert.Equal(restored.Revision, again.Revision);
    }

    [Fact]
    public async Task A_swapped_exercise_with_logged_sets_keeps_the_swap_but_returns_its_plan()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(
            new SeedExercise("bench", "Barbell bench press", "Chest", "Barbell", null),
            new SeedExercise("incline", "Incline dumbbell press", "Chest", "Dumbbell", null));
        var bench = await h.ExerciseId("bench"); var incline = await h.ExerciseId("incline");
        var template = await h.Templates.Create(Harness.Template("Push", Harness.Exercise(bench, "Barbell bench press", Harness.Set(8, 10))), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        var swapped = await h.Workouts.Swap(session.Id, new SessionSubstitutionInput(session.Exercises[0].Id, incline, "Incline dumbbell press", session.Revision, null), default);
        var exercise = swapped.Exercises.Single();
        var logged = await h.Workouts.Save(session.Id, new SessionInput(null, [Input(exercise, [.. exercise.Prescription, exercise.Prescription[0]], [
            new SetInput(20, 9, null, true, Id: exercise.Sets[0].Id), new SetInput(null, null, null, false)])], swapped.Revision, null), default);
        Assert.True(logged.Exercises.Single().CanRestore);

        var restored = await h.Workouts.RestoreExercise(session.Id, new SessionExerciseRestoreInput(exercise.Id, logged.Revision), default);
        var result = restored.Exercises.Single();
        Assert.Equal(incline, result.ExerciseId);
        Assert.Single(result.Sets);
        Assert.Equal(9, result.Sets[0].Reps);
        Assert.False(result.CanRestore);
    }

    [Fact]
    public async Task Restoring_the_plan_of_a_kept_swap_suggests_loads_for_the_replacement_not_the_original()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(
            new SeedExercise("bench", "Barbell bench press", "Chest", "Barbell", null),
            new SeedExercise("incline", "Incline dumbbell press", "Chest", "Dumbbell", null));
        var bench = await h.ExerciseId("bench"); var incline = await h.ExerciseId("incline");
        var template = await h.Templates.Create(Harness.Template("Push",
            Harness.Exercise(bench, "Barbell bench press", Harness.Set(8, 10), Harness.Set(8, 10))), null, 1, 0, default);

        // A finished bench session gives the plan's start snapshot a heavy barbell suggestion.
        var history = await h.Workouts.Start(template.Id, null, default);
        var benchDone = history.Exercises.Single();
        var heavy = await h.Workouts.Save(history.Id, new SessionInput(null, [Input(benchDone, benchDone.Prescription.ToList(), [
            new SetInput(100, 10, 8, true, Id: benchDone.Sets[0].Id), new SetInput(100, 10, 8, true, Id: benchDone.Sets[1].Id)])], history.Revision, null), default);
        await h.Workouts.Finish(history.Id, heavy.Revision, default);

        var session = await h.Workouts.Start(template.Id, null, default);
        var originalLoad = session.Exercises.Single().Sets[1].WeightKg;
        Assert.NotNull(originalLoad);
        var swapped = await h.Workouts.Swap(session.Id, new SessionSubstitutionInput(session.Exercises[0].Id, incline, "Incline dumbbell press", session.Revision, null), default);
        var exercise = swapped.Exercises.Single();
        var replacementLoad = exercise.Sets[1].WeightKg;

        // One set logged on the dumbbells, then a set added: the plan differs, the swap stays.
        var edited = await h.Workouts.Save(session.Id, new SessionInput(null, [Input(exercise, [.. exercise.Prescription, exercise.Prescription[0]], [
            new SetInput(24, 9, null, true, Id: exercise.Sets[0].Id), Keep(exercise.Sets[1]), new SetInput(null, null, null, false)])], swapped.Revision, null), default);

        var restored = await h.Workouts.RestoreExercise(session.Id, new SessionExerciseRestoreInput(exercise.Id, edited.Revision), default);
        var result = restored.Exercises.Single();
        Assert.Equal(incline, result.ExerciseId);
        Assert.Equal(2, result.Sets.Count);
        Assert.Equal(24, result.Sets[0].WeightKg);
        Assert.NotEqual(originalLoad, result.Sets[1].WeightKg);
        Assert.Equal(replacementLoad, result.Sets[1].WeightKg);
    }

    [Fact]
    public async Task Restore_program_defaults_brings_back_removed_exercises_and_drops_unlogged_additions()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(
            new SeedExercise("bench", "Barbell bench press", "Chest", "Barbell", null),
            new SeedExercise("fly", "Cable fly", "Chest", "Cable", null),
            new SeedExercise("dip", "Dip", "Chest", "Bodyweight", null));
        var bench = await h.ExerciseId("bench"); var fly = await h.ExerciseId("fly"); var dip = await h.ExerciseId("dip");
        var template = await h.Templates.Create(Harness.Template("Push",
            Harness.Exercise(bench, "Barbell bench press", Harness.Set(8, 10)),
            Harness.Exercise(fly, "Cable fly", Harness.Set(12, 15), Harness.Set(12, 15))), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        var first = session.Exercises[0];

        // Fly is removed, an unlogged dip is added and the bench gains a logged extra set.
        var edited = await h.Workouts.Save(session.Id, new SessionInput(null, [
            Input(first, [.. first.Prescription, first.Prescription[0]], [Keep(first.Sets[0]), new SetInput(50, 8, null, true)]),
            new SessionExerciseInput(dip, "Dip", null, [Harness.Set(8, 12)], [new SetInput(null, null, null, false)])
        ], session.Revision, null), default);
        Assert.Equal(["Barbell bench press", "Dip"], edited.Exercises.Select(e => e.Name));

        var idempotency = Guid.NewGuid();
        var restored = await h.Workouts.RestoreWorkout(session.Id, new SessionRestoreInput(edited.Revision, idempotency), default);
        Assert.Equal(["Barbell bench press", "Cable fly"], restored.Exercises.Select(e => e.Name));
        var bench2 = restored.Exercises[0];
        Assert.Equal(2, bench2.Sets.Count);
        Assert.True(bench2.Sets[1].Done);
        var flyRow = restored.Exercises[1];
        Assert.Equal(2, flyRow.Sets.Count);
        Assert.False(flyRow.CanRestore);
        Assert.NotEmpty((await h.Db.SessionExercises.SingleAsync(e => e.Id == flyRow.Id)).BaselineJson);

        var replay = await h.Workouts.RestoreWorkout(session.Id, new SessionRestoreInput(edited.Revision, idempotency), default);
        Assert.Equal(restored.Revision, replay.Revision);
        var stale = await Assert.ThrowsAsync<DomainException>(() =>
            h.Workouts.RestoreWorkout(session.Id, new SessionRestoreInput(edited.Revision, Guid.NewGuid()), default));
        Assert.Equal(409, stale.Status);
    }

    [Fact]
    public async Task A_freestyle_workout_has_no_plan_to_restore()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var session = await h.Workouts.Start(null, "Freestyle", default);
        var refused = await Assert.ThrowsAsync<DomainException>(() =>
            h.Workouts.RestoreWorkout(session.Id, new SessionRestoreInput(session.Revision), default));
        Assert.Equal(409, refused.Status);
    }
}
