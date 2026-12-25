using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class WorkoutFinishPlanCarryTests
{
    private static SetPrescription Working(int min = 8, int max = 10, string? rir = "2", double? rpe = null, string? notes = null)
        => new(min, max, rpe, 90, null, null, notes, Rir: rir);

    private static async Task<(Harness h, Guid bench, ProgramView program, SessionView session)> Start(params ProgramWorkoutInput[] days)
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
        return (h, bench, program, session);
    }

    private static TemplateExerciseInput Ex(params SetPrescription[] sets) => Harness.Exercise(null, "Bench", sets);

    private static async Task<SessionView> Save(Harness h, SessionView session, List<SetPrescription> prescription, List<SetInput> sets, string? note = null)
    {
        var ex = session.Exercises.Single();
        return await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(ex.ExerciseId, ex.Name, note ?? ex.Note, prescription, sets, Id: ex.Id)],
            session.Revision, null), default);
    }

    private static async Task<List<SetPrescription>> SetsOf(Harness h, Guid programId, int week)
    {
        var day = await h.Db.Templates.AsNoTracking().SingleAsync(t => t.ProgramId == programId && t.Week == week);
        var row = await h.Db.TemplateExercises.AsNoTracking().SingleAsync(e => e.TemplateId == day.Id);
        return Json.Read<List<SetPrescription>>(row.SetsJson);
    }

    private static string Suffix(string key) => key[key.IndexOf('/')..];

    private static FinishPlanUpdateInput Select(FinishPlanPreview preview, params string[] keys)
    {
        var suffixes = keys.Select(Suffix).ToHashSet();
        var selected = preview.Options!
            .Where(o => suffixes.Contains(Suffix(o.Key)))
            .ToDictionary(o => o.Key, o => o.Targets.Where(t => !t.Skipped).Select(t => t.Id).ToList());
        return new("selected", preview.ChangesHash, preview.ProgramRevision, preview.DayRevisions, selected);
    }

    private static FinishPlanUpdateInput SelectAll(FinishPlanPreview preview)
        => WorkoutFinishPlanTests.SelectAll(preview);

    [Fact]
    public async Task Merges_set_type_and_multiple_rep_changes_without_conflicting_and_keeps_later_progression()
    {
        async Task<(Harness h, ProgramView program, SessionView session, FinishPlanPreview preview)> Setup()
        {
            var (h, _, program, session) = await Start(
                new(1, "W1", "Push", null, [Ex(Working(), Working(), Working())]),
                new(2, "W2", "Push", null, [Ex(Working(), Working(), Working())]),
                new(3, "W3", "Push", null, [Ex(Working(6, 8, "3"), Working(6, 8, "3"), Working(6, 8, "3"))]));
            var ex = session.Exercises.Single();
            var next = new List<SetPrescription>
            {
                ex.Prescription[0] with { Notes = "Myo-reps", RepMin = 12, RepMax = 15 },
                ex.Prescription[1],
                ex.Prescription[2] with { RepMin = 6, RepMax = 8 }
            };
            var sets = ex.Sets.Select(s => new SetInput(60, 10, 8, true, Id: s.Id)).ToList();
            session = await Save(h, session, next, sets);
            return (h, program, session, await h.Workouts.PreviewFinishPlan(session.Id, default));
        }

        // Everything selected together succeeds.
        {
            var (h, program, session, preview) = await Setup();
            await using var _ = h;
            Assert.True(preview.Options!.Count >= 3);
            await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: SelectAll(preview));
            var w2 = await SetsOf(h, program.Id, 2);
            Assert.Equal("Myo-reps", w2[0].Notes);
            Assert.Equal(12, w2[0].RepMin);
            Assert.Equal(15, w2[0].RepMax);
            Assert.Equal(6, w2[2].RepMin);
            Assert.Equal(8, w2[2].RepMax);
            var w3 = await SetsOf(h, program.Id, 3);
            Assert.Equal("Myo-reps", w3[0].Notes);
            Assert.Equal(6, w3[0].RepMin);
            Assert.Equal(8, w3[0].RepMax);
        }

        // Each offered option selected alone succeeds and changes the target.
        var (probe, _, _, probePreview) = await Setup();
        var keys = probePreview.Options!.Select(o => o.Key).ToList();
        await probe.DisposeAsync();
        foreach (var key in keys)
        {
            var (h, prog, session, preview) = await Setup();
            await using var _ = h;
            var update = Select(preview, key);
            Assert.Single(update.Selected!);
            await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: update);
            var w2 = await SetsOf(h, prog.Id, 2);
            if (key.EndsWith("/set/0/type")) Assert.Equal("Myo-reps", w2[0].Notes);
            if (key.EndsWith("/set/0/reps")) Assert.Equal(12, w2[0].RepMin);
            if (key.EndsWith("/set/2/reps")) Assert.Equal(6, w2[2].RepMin);
        }
    }

    [Fact]
    public async Task Turning_two_working_sets_into_myo_reps_succeeds_together_and_alone()
    {
        async Task<(Harness h, ProgramView program, SessionView session, FinishPlanPreview preview)> Setup()
        {
            var (h, _, program, session) = await Start(
                new(1, "W1", "Push", null, [Ex(Working(), Working(), Working())]),
                new(2, "W2", "Push", null, [Ex(Working(), Working(), Working())]),
                new(3, "W3", "Push", null, [Ex(Working(6, 8, "3"), Working(6, 8, "3"), Working(6, 8, "3"))]));
            var ex = session.Exercises.Single();
            var next = new List<SetPrescription>
            {
                ex.Prescription[0] with { Notes = "Myo-reps" },
                ex.Prescription[1] with { Notes = "Myo-reps" },
                ex.Prescription[2]
            };
            var sets = ex.Sets.Select(s => new SetInput(60, 10, 8, true, Id: s.Id)).ToList();
            session = await Save(h, session, next, sets);
            return (h, program, session, await h.Workouts.PreviewFinishPlan(session.Id, default));
        }

        var (h, program, session, preview) = await Setup();
        await using var _ = h;
        Assert.Equal(2, preview.Options!.Count);
        await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: SelectAll(preview));
        var w2 = await SetsOf(h, program.Id, 2);
        var w3 = await SetsOf(h, program.Id, 3);
        Assert.Equal("Myo-reps", w2[0].Notes);
        Assert.Equal("Myo-reps", w2[1].Notes);
        Assert.Equal("Myo-reps", w3[0].Notes);
        Assert.Equal("Myo-reps", w3[1].Notes);
        Assert.Equal(6, w3[0].RepMin);
        Assert.Equal(6, w3[1].RepMin);

        foreach (var key in preview.Options!.Select(o => o.Key))
        {
            var (h2, p2Prog, s2, p2) = await Setup();
            await using var __ = h2;
            var update = Select(p2, key);
            Assert.Single(update.Selected!);
            await h2.Workouts.Finish(s2.Id, s2.Revision, default, planUpdate: update);
            var w2Solo = await SetsOf(h2, p2Prog.Id, 2);
            var idx = key.EndsWith("/set/0/type") ? 0 : 1;
            Assert.Equal("Myo-reps", w2Solo[idx].Notes);
            Assert.Null(w2Solo[1 - idx].Notes);
        }
    }

    [Fact]
    public async Task Refuses_merged_additions_past_24_sets_without_mutating_target()
    {
        var w1Sets = Enumerable.Range(0, 3).Select(_ => Working()).ToArray();
        var w2Sets = Enumerable.Range(0, 23).Select(_ => Working()).ToArray();
        var (h, _, program, session) = await Start(
            new(1, "W1", "Push", null, [Ex(w1Sets)]),
            new(2, "W2", "Push", null, [Ex(w2Sets)]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        var next = ex.Prescription.Concat([Working(), Working()]).ToList();
        var sets = ex.Sets.Select(s => new SetInput(60, 8, 8, true, Id: s.Id))
            .Concat([new SetInput(60, 8, 8, true), new SetInput(60, 8, 8, true)]).ToList();
        session = await Save(h, session, next, sets);
        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        Assert.Equal(2, preview.Options!.Count);

        var err = await Assert.ThrowsAsync<DomainException>(() =>
            h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: SelectAll(preview)));
        Assert.Equal(409, err.Status);
        Assert.Equal(23, (await SetsOf(h, program.Id, 2)).Count);
    }

    [Fact]
    public async Task Replacing_the_only_set_offers_one_replace_option_and_never_leaves_zero_sets()
    {
        var (h, _, program, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working(8, 10, "2"))]),
            new(2, "W2", "Push", null, [Ex(Working(8, 10, "2"))]),
            new(3, "W3", "Push", null, [Ex(Working(6, 8, "3"))]));
        await using var _ = h;
        var replacement = Working(12, 15, "1");
        session = await Save(h, session, [replacement], [new SetInput(50, 12, 9, true)]);
        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var option = Assert.Single(preview.Options!);
        Assert.EndsWith("/replace", option.Key);
        Assert.Contains("Replace", option.Label);
        var w2 = Assert.Single(option.Targets, t => t.Label.Contains("W2"));
        var w3 = Assert.Single(option.Targets, t => t.Label.Contains("W3"));
        Assert.False(w2.Skipped);
        Assert.True(w3.Skipped);
        Assert.Contains("plans its own", w3.Reason);

        await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: SelectAll(preview));
        var updatedW2 = await SetsOf(h, program.Id, 2);
        Assert.Single(updatedW2);
        Assert.Equal(12, updatedW2[0].RepMin);
        Assert.Equal(15, updatedW2[0].RepMax);
        Assert.Equal("1", updatedW2[0].Rir);
        Assert.Equal(6, (await SetsOf(h, program.Id, 3))[0].RepMin);
    }

    [Fact]
    public async Task Removing_all_sets_on_a_target_is_refused_with_409_instead_of_leaving_zero()
    {
        var (h, _, program, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working(), Working(), Working())]),
            new(2, "W2", "Push", null, [Ex(Working(), Working())]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        session = await Save(h, session, [ex.Prescription[2]], [new SetInput(60, 8, 8, true, Id: ex.Sets[2].Id)]);
        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        Assert.Equal(2, preview.Options!.Count);
        var err = await Assert.ThrowsAsync<DomainException>(() =>
            h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: SelectAll(preview)));
        Assert.Equal(409, err.Status);
        Assert.Equal(2, (await SetsOf(h, program.Id, 2)).Count);
    }

    [Fact]
    public async Task Advances_program_revision_when_finish_plan_updates_a_day_even_if_complete_returns_early()
    {
        var (h, _, program, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working())]),
            new(2, "W2", "Push", null, [Ex(Working())]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        session = await Save(h, session, ex.Prescription, [new SetInput(60, 8, 8, true, Id: ex.Sets[0].Id)], note: "Updated note");
        var dbSession = await h.Db.Workouts.SingleAsync(w => w.Id == session.Id);
        dbSession.ProgramDayProgressId = null;
        await h.Db.SaveChangesAsync();

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var w2Before = (await h.Templates.Get(program.Workouts.Single(d => d.Week == 2).Id, default)).Revision;
        var progBefore = (await h.Programs.Get(program.Id, default)).Revision;

        await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: SelectAll(preview));

        Assert.Equal(w2Before + 1, (await h.Templates.Get(program.Workouts.Single(d => d.Week == 2).Id, default)).Revision);
        Assert.Equal(progBefore + 1, (await h.Programs.Get(program.Id, default)).Revision);
    }

    [Fact]
    public async Task Labels_two_added_sets_individually_without_saying_3_to_4_for_both()
    {
        var (h, _, _, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working(), Working(), Working())]),
            new(2, "W2", "Push", null, [Ex(Working(), Working(), Working())]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        var next = ex.Prescription.Concat([Working(10, 12), Working(12, 15)]).ToList();
        var sets = ex.Sets.Select(s => new SetInput(60, 8, 8, true, Id: s.Id))
            .Concat([new SetInput(55, 10, 8, true), new SetInput(50, 12, 8, true)]).ToList();
        session = await Save(h, session, next, sets);
        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        Assert.Equal(2, preview.Options!.Count);
        foreach (var option in preview.Options!)
        {
            var change = Assert.Single(option.Targets).Change ?? "";
            Assert.DoesNotContain("3 → 4 sets", change);
        }
        var changes = preview.Options!.Select(o => Assert.Single(o.Targets).Change).ToList();
        Assert.NotEqual(changes[0], changes[1]);
    }
}
