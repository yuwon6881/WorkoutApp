using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class WorkoutFinishPlanReviewTests
{
    private static SetPrescription Working(int min = 8, int max = 10, string? rir = "2", int? rest = 90, string? notes = null)
        => new(min, max, null, rest, null, null, notes, Rir: rir);

    private static SetPrescription Warmup(int min = 10, int max = 10)
        => new(min, max, null, 60, null, null, null, Warmup: true);

    private static async Task<(Harness h, ProgramView program, SessionView session)> Start(params ProgramWorkoutInput[] days)
    {
        var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench", "Chest", "Barbell", null));
        var bench = await h.ExerciseId("bench");
        var program = await h.Programs.Create(new ProgramInput("Program", days.Select(d => d with
        {
            Exercises = d.Exercises.Select(e => e with { ExerciseId = bench }).ToList()
        }).ToList()), true, null, default);
        var session = await h.Workouts.Start(program.Workouts.Single(d => d.Week == 1).Id, null, default);
        return (h, program, session);
    }

    private static TemplateExerciseInput Ex(params SetPrescription[] sets) => Harness.Exercise(null, "Bench", sets);

    private static async Task<SessionView> Save(Harness h, SessionView session, List<SetPrescription> prescription, List<SetInput> sets)
    {
        var ex = session.Exercises.Single();
        return await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(ex.ExerciseId, ex.Name, ex.Note, prescription, sets, Id: ex.Id)],
            session.Revision, null), default);
    }

    private static async Task<int> RevisionOf(Harness h, Guid programId, int week)
        => (await h.Db.Templates.AsNoTracking().SingleAsync(t => t.ProgramId == programId && t.Week == week)).Revision;

    private static async Task<List<SetPrescription>> SetsOf(Harness h, Guid programId, int week)
    {
        var day = await h.Db.Templates.AsNoTracking().SingleAsync(t => t.ProgramId == programId && t.Week == week);
        var row = await h.Db.TemplateExercises.AsNoTracking().SingleAsync(e => e.TemplateId == day.Id);
        return Json.Read<List<SetPrescription>>(row.SetsJson);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Deleted_warmup_restored_offers_nothing(bool wholeWorkout)
    {
        var (h, _, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Warmup(10, 10), Working(8, 10), Working(8, 10))]),
            new(2, "W2", "Push", null, [Ex(Warmup(10, 10), Working(8, 10), Working(8, 10))]),
            new(3, "W3", "Push", null, [Ex(Warmup(6, 6), Working(6, 8), Working(6, 8))]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        session = await Save(h, session,
            ex.Prescription.Skip(1).ToList(),
            ex.Sets.Skip(1).Select(s => new SetInput(60, 8, 8, false, Id: s.Id)).ToList());

        session = wholeWorkout
            ? await h.Workouts.RestoreWorkout(session.Id, new SessionRestoreInput(session.Revision), default)
            : await h.Workouts.RestoreExercise(session.Id, new SessionExerciseRestoreInput(ex.Id, session.Revision), default);

        var restored = session.Exercises.Single();
        session = await Save(h, session, restored.Prescription,
            restored.Sets.Select(s => new SetInput(s.Warmup ? 30 : 60, s.Warmup ? 10 : 8, s.Warmup ? null : 8, !s.Warmup, Warmup: s.Warmup, Id: s.Id)).ToList());

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        Assert.Empty(preview.Edits);
        Assert.Empty(preview.Options!);
    }

    [Fact]
    public async Task Deleted_last_working_set_restored_offers_nothing()
    {
        var (h, _, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working(8, 10), Working(8, 10), Working(8, 10))]),
            new(2, "W2", "Push", null, [Ex(Working(8, 10), Working(8, 10), Working(8, 10))]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        session = await Save(h, session,
            ex.Prescription.Take(2).ToList(),
            ex.Sets.Take(2).Select(s => new SetInput(60, 8, 8, false, Id: s.Id)).ToList());
        session = await h.Workouts.RestoreExercise(session.Id, new SessionExerciseRestoreInput(ex.Id, session.Revision), default);
        var restored = session.Exercises.Single();
        session = await Save(h, session, restored.Prescription,
            restored.Sets.Select(s => new SetInput(60, 8, 8, true, Id: s.Id)).ToList());

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        Assert.Empty(preview.Edits);
        Assert.Empty(preview.Options!);
    }

    [Fact]
    public async Task Deleted_last_working_set_replaced_with_identical_set_offers_nothing()
    {
        var (h, _, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working(8, 10), Working(8, 10), Working(8, 10))]),
            new(2, "W2", "Push", null, [Ex(Working(8, 10), Working(8, 10), Working(8, 10))]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        var readded = ex.Prescription[2] with { RepsSource = "userEdited", RpeSource = "userEdited", RestSource = "userEdited" };
        session = await Save(h, session,
            [ex.Prescription[0], ex.Prescription[1], readded],
            [new SetInput(60, 8, 8, true, Id: ex.Sets[0].Id), new SetInput(60, 8, 8, true, Id: ex.Sets[1].Id), new SetInput(60, 8, 8, true)]);

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        Assert.Empty(preview.Edits);
        Assert.Empty(preview.Options!);
    }

    [Fact]
    public async Task Deleting_8_10_set_and_adding_12_15_set_offers_remove_and_add()
    {
        var (h, _, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working(8, 10), Working(8, 10), Working(8, 10))]),
            new(2, "W2", "Push", null, [Ex(Working(8, 10), Working(8, 10), Working(8, 10))]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        session = await Save(h, session,
            [ex.Prescription[0], ex.Prescription[1], Working(12, 15)],
            [new SetInput(60, 8, 8, true, Id: ex.Sets[0].Id), new SetInput(60, 8, 8, true, Id: ex.Sets[1].Id), new SetInput(50, 12, 8, true)]);

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        Assert.Equal(2, preview.Options!.Count);
        Assert.Contains(preview.Options!, o => o.Key.Contains("/remove/"));
        Assert.Contains(preview.Options!, o => o.Key.Contains("/add/"));
    }

    [Fact]
    public async Task Program_updates_group_target_rows_by_exact_change_list()
    {
        var (h, _, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working(8, 10), Working(8, 10), Working(8, 10))]),
            new(2, "W2", "Push", null, [Ex(Working(8, 10), Working(8, 10), Working(8, 10))]),
            new(3, "W3", "Push", null, [Ex(Working(6, 8, "3"), Working(6, 8, "3"), Working(6, 8, "3"))]),
            new(4, "W4", "Push", null, [Ex(Working(8, 10), Working(8, 10), Working(8, 10))]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        session = await Save(h, session,
            [ex.Prescription[0] with { Notes = "Myo-reps" }, ex.Prescription[1], ex.Prescription[2] with { RepMin = 12, RepMax = 15 }],
            ex.Sets.Select(s => new SetInput(60, 10, 8, true, Id: s.Id)).ToList());
        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);

        var saved = await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: WorkoutFinishPlanTests.SelectAll(preview));

        Assert.Equal(2, saved.ProgramUpdates!.Count);
        var twoSets = Assert.Single(saved.ProgramUpdates!, u => u.Changes.SequenceEqual(["Updated prescriptions for 2 sets"]));
        Assert.Equal(2, twoSets.Occurrences);
        var oneSet = Assert.Single(saved.ProgramUpdates!, u => u.Changes.SequenceEqual(["Updated prescriptions for 1 set"]));
        Assert.Equal(1, oneSet.Occurrences);
    }

    [Fact]
    public async Task Target_already_matching_the_change_is_not_counted_or_bumped()
    {
        var (h, program, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working(rest: 90))]),
            new(2, "W2", "Push", null, [Ex(Working(rest: 45))]),
            new(3, "W3", "Push", null, [Ex(Working(rest: 90))]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        session = await Save(h, session,
            [ex.Prescription[0] with { RestSeconds = 45 }],
            [new SetInput(60, 8, 8, true, Id: ex.Sets[0].Id)]);
        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var w2Before = await RevisionOf(h, program.Id, 2);
        var w3Before = await RevisionOf(h, program.Id, 3);

        var saved = await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: WorkoutFinishPlanTests.SelectAll(preview));

        Assert.Equal(w2Before, await RevisionOf(h, program.Id, 2));
        Assert.Equal(w3Before + 1, await RevisionOf(h, program.Id, 3));
        Assert.Equal(45, (await SetsOf(h, program.Id, 3))[0].RestSeconds);
        var update = Assert.Single(saved.ProgramUpdates!);
        Assert.Equal(1, update.Occurrences);
    }
}
