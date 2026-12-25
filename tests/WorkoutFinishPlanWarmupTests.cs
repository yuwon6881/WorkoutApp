using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class WorkoutFinishPlanWarmupTests
{
    private static SetPrescription Working(int min = 8, int max = 10, string? rir = "2", double? rpe = null, string? load = null, string? repsText = null)
        => new(min, max, rpe, 90, null, load, null, RepsText: repsText, Rir: rir);

    private static SetPrescription Warmup(int min = 5, int max = 5, double? rpe = null, string? rir = null)
        => new(min, max, rpe, 60, null, null, null, Rir: rir, Warmup: true);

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
        return new("selected", preview.ChangesHash, preview.ProgramRevision, preview.DayRevisions,
            preview.Options!.Where(o => suffixes.Contains(Suffix(o.Key)))
                .ToDictionary(o => o.Key, o => o.Targets.Where(t => !t.Skipped).Select(t => t.Id).ToList()));
    }

    [Fact]
    public async Task Leading_warmups_are_matched_by_id_and_appended_to_target_warmups_without_effort()
    {
        async Task<(Harness h, ProgramView program, SessionView session, FinishPlanPreview preview)> Setup()
        {
            var (h, program, session) = await Start(
                new(1, "W1", "Push", null, [Ex(Working(), Working(), Working())]),
                new(2, "W2", "Push", null, [Ex(Warmup(10, 10), Working(6, 8, "3"), Working(6, 8, "3"), Working(6, 8, "3"))]),
                new(3, "W3", "Push", null, [Ex(Working(6, 8, "3"), Working(6, 8, "3"), Working(6, 8, "3"))]));
            var ex = session.Exercises.Single();
            var next = (List<SetPrescription>)[Warmup(5, 5, rpe: 7), Warmup(3, 3, rir: "3"), .. ex.Prescription];
            var sets = (List<SetInput>)
            [
                new(30, 5, null, true, Warmup: true),
                new(45, 3, null, true, Warmup: true),
                .. ex.Sets.Select(s => new SetInput(60, 8, 8, true, Id: s.Id))
            ];
            session = await Save(h, session, next, sets);
            return (h, program, session, await h.Workouts.PreviewFinishPlan(session.Id, default));
        }

        var (h, program, session, preview) = await Setup();
        await using var _ = h;
        Assert.Equal(2, preview.Options!.Count);
        Assert.All(preview.Options!, o => Assert.Contains("/add-warmup/", o.Key));
        Assert.All(preview.Options!, o => Assert.Contains("Add warm-up", o.Label));

        await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: WorkoutFinishPlanTests.SelectAll(preview));
        var w2 = await SetsOf(h, program.Id, 2);
        Assert.Equal(6, w2.Count);
        Assert.Equal([true, true, true, false, false, false], w2.Select(s => s.Warmup));
        Assert.Equal(10, w2[0].RepMin);
        Assert.Equal(5, w2[1].RepMin);
        Assert.Equal(3, w2[2].RepMin);
        Assert.Null(w2[1].TargetRpe);
        Assert.Null(w2[1].Rir);
        Assert.Null(w2[2].TargetRpe);
        Assert.Null(w2[2].Rir);
        Assert.Equal(6, w2[3].RepMin);

        var w3 = await SetsOf(h, program.Id, 3);
        Assert.Equal(5, w3.Count);
        Assert.Equal([true, true, false, false, false], w3.Select(s => s.Warmup));

        foreach (var key in preview.Options!.Select(o => o.Key))
        {
            var (h2, p2Prog, s2, p2) = await Setup();
            await using var __ = h2;
            var update = Select(p2, key);
            Assert.Single(update.Selected!);
            await h2.Workouts.Finish(s2.Id, s2.Revision, default, planUpdate: update);
            Assert.Equal(5, (await SetsOf(h2, p2Prog.Id, 2)).Count);
            Assert.Equal(4, (await SetsOf(h2, p2Prog.Id, 3)).Count);
        }
    }

    [Fact]
    public async Task Moving_a_working_set_to_front_as_warmup_is_remove_plus_cleared_warmup()
    {
        async Task<(Harness h, ProgramView program, SessionView session, FinishPlanPreview preview)> Setup()
        {
            var (h, program, session) = await Start(
                new(1, "W1", "Push", null, [Ex(Working(), Working(), Working())]),
                new(2, "W2", "Push", null, [Ex(Working(6, 8, "3"), Working(6, 8, "3"), Working(6, 8, "3"))]));
            var ex = session.Exercises.Single();
            var next = new List<SetPrescription>
            {
                ex.Prescription[2] with { Warmup = true, LoadText = "80%", TargetRpe = 8, Rir = "2" },
                ex.Prescription[0],
                ex.Prescription[1]
            };
            var sets = new List<SetInput>
            {
                new(40, 8, null, true, Warmup: true, Id: ex.Sets[2].Id),
                new(60, 8, 8, true, Id: ex.Sets[0].Id),
                new(60, 8, 8, true, Id: ex.Sets[1].Id)
            };
            session = await Save(h, session, next, sets);
            return (h, program, session, await h.Workouts.PreviewFinishPlan(session.Id, default));
        }

        var (h, program, session, preview) = await Setup();
        await using var _ = h;
        Assert.Contains(preview.Options!, o => o.Key.Contains("/remove/2"));
        Assert.Contains(preview.Options!, o => o.Key.Contains("/add-warmup/"));
        Assert.Equal(2, preview.Options!.Count);

        await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: WorkoutFinishPlanTests.SelectAll(preview));
        var w2 = await SetsOf(h, program.Id, 2);
        Assert.Equal(3, w2.Count);
        Assert.True(w2[0].Warmup);
        Assert.Null(w2[0].RepMin);
        Assert.Null(w2[0].RepMax);
        Assert.Null(w2[0].RepsText);
        Assert.Null(w2[0].LoadText);
        Assert.Null(w2[0].TargetRpe);
        Assert.Null(w2[0].Rir);
        Assert.Equal(6, w2[1].RepMin);
        Assert.Equal(6, w2[2].RepMin);

        foreach (var key in preview.Options!.Select(o => o.Key))
        {
            var (h2, p2Prog, s2, p2) = await Setup();
            await using var __ = h2;
            var update = Select(p2, key);
            Assert.Single(update.Selected!);
            await h2.Workouts.Finish(s2.Id, s2.Revision, default, planUpdate: update);
            var expectedCount = key.Contains("/remove/") ? 2 : 4;
            Assert.Equal(expectedCount, (await SetsOf(h2, p2Prog.Id, 2)).Count);
        }
    }

    [Fact]
    public async Task Turning_unmoved_working_sets_into_warmups_places_them_before_working_sets()
    {
        var (h, program, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working(), Working(), Working())]),
            new(2, "W2", "Push", null, [Ex(Working(), Working(), Working())]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        var next = new List<SetPrescription>
        {
            ex.Prescription[0] with { Warmup = true, TargetRpe = null, Rir = null },
            ex.Prescription[1] with { Warmup = true, TargetRpe = null, Rir = null },
            ex.Prescription[2]
        };
        var sets = new List<SetInput>
        {
            new(40, 8, null, true, Warmup: true, Id: ex.Sets[0].Id),
            new(50, 8, null, true, Warmup: true, Id: ex.Sets[1].Id),
            new(60, 8, 8, true, Id: ex.Sets[2].Id)
        };
        session = await Save(h, session, next, sets);
        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        Assert.Contains(preview.Options!, o => o.Key.EndsWith("/set/0/type"));
        var second = Assert.Single(preview.Options!, o => o.Key.EndsWith("/set/1/type"));

        await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: Select(preview, second.Key));
        var w2 = await SetsOf(h, program.Id, 2);
        Assert.Equal([true, false, false], w2.Select(s => s.Warmup));
        Assert.Null(w2[0].RepMin);
        Assert.Null(w2[0].TargetRpe);
        Assert.Null(w2[0].Rir);
    }

    [Fact]
    public async Task Converting_working_set_to_warmup_clears_targets_and_ignores_target_own_progression()
    {
        var (h, program, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working(8, 10, "2", 8, "80%", "8-10"), Working(8, 10))]),
            new(2, "W2", "Push", null, [Ex(Working(6, 8, "1", 9, "85%", "6-8"), Working(6, 8))]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        var next = new List<SetPrescription> { ex.Prescription[0] with { Warmup = true }, ex.Prescription[1] };
        var sets = new List<SetInput>
        {
            new(40, 8, null, true, Warmup: true, Id: ex.Sets[0].Id),
            new(80, 8, 8, true, Id: ex.Sets[1].Id)
        };
        session = await Save(h, session, next, sets);
        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var option = Assert.Single(preview.Options!);
        Assert.EndsWith("/set/0/type", option.Key);
        var target = Assert.Single(option.Targets);
        Assert.False(target.Skipped);

        await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: WorkoutFinishPlanTests.SelectAll(preview));
        var w2 = await SetsOf(h, program.Id, 2);
        Assert.True(w2[0].Warmup);
        Assert.Null(w2[0].RepMin);
        Assert.Null(w2[0].RepMax);
        Assert.Null(w2[0].RepsText);
        Assert.Null(w2[0].LoadText);
        Assert.Null(w2[0].TargetRpe);
        Assert.Null(w2[0].Rir);
        Assert.Equal(6, w2[1].RepMin);
        Assert.Equal(8, w2[1].RepMax);
    }

    [Fact]
    public async Task Switching_set_type_to_warmup_or_myo_and_back_offers_nothing()
    {
        var (h, _, session) = await Start(
            new(1, "W1", "Push", null, [Ex(Working(), Working())]),
            new(2, "W2", "Push", null, [Ex(Working(), Working())]));
        await using var _ = h;
        var ex = session.Exercises.Single();
        session = await Save(h, session,
            [ex.Prescription[0] with { Warmup = true, RpeSource = "userEdited" }, ex.Prescription[1] with { Notes = "Myo-reps", RpeSource = "userEdited" }],
            [new SetInput(40, 8, null, false, Warmup: true, Id: ex.Sets[0].Id), new SetInput(60, 8, 8, false, Id: ex.Sets[1].Id)]);
        session = await Save(h, session,
            [ex.Prescription[0] with { Warmup = false, RpeSource = "userEdited" }, ex.Prescription[1] with { Notes = null, RpeSource = "userEdited" }],
            [new SetInput(60, 8, 8, true, Id: ex.Sets[0].Id), new SetInput(60, 8, 8, true, Id: ex.Sets[1].Id)]);
        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        Assert.Empty(preview.Edits);
        Assert.Empty(preview.Options!);
    }
}
