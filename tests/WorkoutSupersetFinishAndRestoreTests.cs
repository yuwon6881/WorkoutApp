using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class WorkoutSupersetFinishAndRestoreTests
{
    private static async Task<(Harness h, Dictionary<string, Guid> ids)> Seeded()
    {
        var h = await Harness.Create();
        await h.SignIn();
        var names = new[] { ("x", "X"), ("a", "A"), ("y", "Y"), ("b", "B"), ("c", "C"), ("d", "D"), ("e", "E") };
        await h.Seed(names.Select(n => new SeedExercise(n.Item1, n.Item2, "Chest", "Barbell", null)).ToArray());
        var ids = new Dictionary<string, Guid>();
        foreach (var (slug, _) in names) ids[slug] = await h.ExerciseId(slug);
        return (h, ids);
    }

    private static TemplateExerciseInput Ex(Dictionary<string, Guid> ids, string slug, string group = "", string? role = null)
        => Harness.Exercise(ids[slug], slug.ToUpperInvariant(), Harness.Set(8, 10)) with { SequenceGroup = group, RepeatRole = role };

    private static SessionExerciseInput SEx(SessionExerciseView e, string group, bool done = true)
        => new(e.ExerciseId, e.Name, e.Note, e.Prescription, [new SetInput(60, 8, 8, done, Id: e.Sets[0].Id)],
            SequenceGroup: group, Id: e.Id, SourceTemplateExerciseId: e.SourceTemplateExerciseId, SourceSlotKey: e.SourceSlotKey);

    private static FinishPlanUpdateInput Select(FinishPlanPreview preview, params string[] keys)
        => new("selected", preview.ChangesHash, preview.ProgramRevision, preview.DayRevisions,
            preview.Options!.Where(o => keys.Contains(o.Key))
                .ToDictionary(o => o.Key, o => o.Targets.Where(t => !t.Skipped).Select(t => t.Id).ToList()));

    [Fact]
    public async Task Carrying_a_pairing_forward_gathers_partners_in_order_and_renumbers_positions()
    {
        var (h, ids) = await Seeded();
        await using var _ = h;
        var program = await h.Programs.Create(new ProgramInput("Gather", [
            new(1, "W1", null, null, [Ex(ids, "x"), Ex(ids, "a"), Ex(ids, "y"), Ex(ids, "b")]),
            new(2, "W2", null, null, [Ex(ids, "x"), Ex(ids, "b"), Ex(ids, "y"), Ex(ids, "a")])
        ]), true, null, default);
        var session = await h.Workouts.Start(program.Workouts.Single(d => d.Week == 1).Id, null, default);
        session = await h.Workouts.Save(session.Id, new SessionInput(null, [
            SEx(session.Exercises[0], ""),
            SEx(session.Exercises[1], "A1"),
            SEx(session.Exercises[3], "A2"),
            SEx(session.Exercises[2], "")
        ], session.Revision, null), default);

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var option = Assert.Single(preview.Options!, o => o.Key.StartsWith("pairs/"));
        Assert.Equal("pairs/0", option.Key);
        var target = Assert.Single(option.Targets);

        await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: Select(preview, option.Key));
        var rows = await h.Db.TemplateExercises.Where(r => r.TemplateId == target.Id).OrderBy(r => r.Position).ToListAsync();
        Assert.Equal(["X", "A", "B", "Y"], rows.Select(r => r.SourceName));
        Assert.Equal(["", "A1", "A2", ""], rows.Select(r => r.SequenceGroup));
        Assert.Equal([0, 1, 2, 3], rows.Select(r => r.Position));
    }

    [Fact]
    public async Task Two_independent_supersets_review_separately_and_apply_independently()
    {
        var (h, ids) = await Seeded();
        await using var _ = h;
        var program = await h.Programs.Create(new ProgramInput("Split", [
            new(1, "W1", null, null, [Ex(ids, "a"), Ex(ids, "b"), Ex(ids, "c"), Ex(ids, "d")]),
            new(2, "W2", null, null, [Ex(ids, "a"), Ex(ids, "b"), Ex(ids, "c"), Ex(ids, "d")])
        ]), true, null, default);
        var session = await h.Workouts.Start(program.Workouts.Single(d => d.Week == 1).Id, null, default);
        session = await h.Workouts.Save(session.Id, new SessionInput(null, [
            SEx(session.Exercises[0], "A1"), SEx(session.Exercises[1], "A2"),
            SEx(session.Exercises[2], "B1"), SEx(session.Exercises[3], "B2")
        ], session.Revision, null), default);

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var pairOptions = preview.Options!.Where(o => o.Key.StartsWith("pairs/")).OrderBy(o => o.Key).ToList();
        Assert.Equal(["pairs/0", "pairs/1"], pairOptions.Select(o => o.Key));

        await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: Select(preview, "pairs/1"));
        var week2Id = program.Workouts.Single(d => d.Week == 2).Id;
        var rows = await h.Db.TemplateExercises.Where(r => r.TemplateId == week2Id)
            .OrderBy(r => r.Position).ToListAsync();
        Assert.Equal(["", "", "B1", "B2"], rows.Select(r => r.SequenceGroup));
    }

    [Fact]
    public async Task Groups_that_exchanged_an_exercise_count_as_one_option()
    {
        var (h, ids) = await Seeded();
        await using var _ = h;
        var program = await h.Programs.Create(new ProgramInput("Exchange", [
            new(1, "W1", null, null, [Ex(ids, "a", "A1"), Ex(ids, "b", "A2"), Ex(ids, "c", "B1"), Ex(ids, "d", "B2")]),
            new(2, "W2", null, null, [Ex(ids, "a", "A1"), Ex(ids, "b", "A2"), Ex(ids, "c", "B1"), Ex(ids, "d", "B2")])
        ]), true, null, default);
        var session = await h.Workouts.Start(program.Workouts.Single(d => d.Week == 1).Id, null, default);
        session = await h.Workouts.Save(session.Id, new SessionInput(null, [
            SEx(session.Exercises[0], "A1"), SEx(session.Exercises[1], "A2"),
            SEx(session.Exercises[2], "A3"), SEx(session.Exercises[3], "")
        ], session.Revision, null), default);

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var pairOption = Assert.Single(preview.Options!, o => o.Key.StartsWith("pairs/"));
        Assert.Equal("pairs/0", pairOption.Key);
    }

    [Fact]
    public async Task Exercise_added_mid_workout_skips_only_its_own_superset()
    {
        var (h, ids) = await Seeded();
        await using var _ = h;
        var program = await h.Programs.Create(new ProgramInput("Added", [
            new(1, "W1", null, null, [Ex(ids, "a"), Ex(ids, "b"), Ex(ids, "c"), Ex(ids, "d")]),
            new(2, "W2", null, null, [Ex(ids, "a"), Ex(ids, "b"), Ex(ids, "c"), Ex(ids, "d")])
        ]), true, null, default);
        var session = await h.Workouts.Start(program.Workouts.Single(d => d.Week == 1).Id, null, default);
        session = await h.Workouts.Save(session.Id, new SessionInput(null, [
            SEx(session.Exercises[0], "A1"),
            new SessionExerciseInput(ids["e"], "E", null, [Harness.Set(8, 10)], [new SetInput(40, 8, 8, true)], SequenceGroup: "A2"),
            SEx(session.Exercises[1], ""),
            SEx(session.Exercises[2], "B1"),
            SEx(session.Exercises[3], "B2")
        ], session.Revision, null), default);

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var pairOption = Assert.Single(preview.Options!, o => o.Key.StartsWith("pairs/"));
        Assert.Contains("B", pairOption.Label);
        await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate: Select(preview, pairOption.Key));
        var week2Id = program.Workouts.Single(d => d.Week == 2).Id;
        var rows = await h.Db.TemplateExercises.Where(r => r.TemplateId == week2Id)
            .OrderBy(r => r.Position).ToListAsync();
        Assert.Equal(["", "", "B1", "B2"], rows.Select(r => r.SequenceGroup));
    }

    [Fact]
    public async Task Restore_workout_restores_groups_even_when_logged_and_clears_added_and_orphan_groups()
    {
        var (h, ids) = await Seeded();
        await using var _ = h;
        var template = await h.Templates.Create(Harness.Template("Push",
            Ex(ids, "a", "A1"), Ex(ids, "b", "A2"), Ex(ids, "c", "")), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        session = await h.Workouts.Save(session.Id, new SessionInput(null, [
            SEx(session.Exercises[0], "B1", done: true),
            SEx(session.Exercises[1], "", done: true),
            SEx(session.Exercises[2], "B2", done: true),
            new SessionExerciseInput(ids["d"], "D", null, [Harness.Set(8, 10)], [new SetInput(40, 8, 8, true)], SequenceGroup: "B3")
        ], session.Revision, null), default);

        var restored = await h.Workouts.RestoreWorkout(session.Id, new SessionRestoreInput(session.Revision), default);
        Assert.Equal(["A1", "A2", "", ""], restored.Exercises.Select(e => e.SequenceGroup));

        // Clear one partner's baseline so the other is left alone in group A -> orphan must clear.
        var dbB = await h.Db.SessionExercises.SingleAsync(e => e.Id == restored.Exercises[1].Id);
        h.Db.SessionExercises.Remove(dbB);
        var dbSession = await h.Db.Workouts.SingleAsync(w => w.Id == session.Id);
        dbSession.StartPlanJson = "[]";
        await h.Db.SaveChangesAsync();
        var orphanCleared = await h.Workouts.RestoreWorkout(session.Id, new SessionRestoreInput(restored.Revision), default);
        Assert.Equal("", orphanCleared.Exercises.Single(e => e.Name == "A").SequenceGroup);
    }

    [Fact]
    public async Task Restore_single_exercise_leaves_its_current_pairing_alone()
    {
        var (h, ids) = await Seeded();
        await using var _ = h;
        var template = await h.Templates.Create(Harness.Template("Push",
            Ex(ids, "a", ""), Ex(ids, "b", "")), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        session = await h.Workouts.Save(session.Id, new SessionInput(null, [
            SEx(session.Exercises[0], "A1", done: false),
            SEx(session.Exercises[1], "A2", done: false)
        ], session.Revision, null), default);
        session = await h.Workouts.Swap(session.Id, new SessionSubstitutionInput(session.Exercises[0].Id, ids["c"], "C", session.Revision, null), default);

        var restored = await h.Workouts.RestoreExercise(session.Id, new SessionExerciseRestoreInput(session.Exercises[0].Id, session.Revision), default);
        Assert.Equal(["A1", "A2"], restored.Exercises.Select(e => e.SequenceGroup));
        Assert.Equal("A", restored.Exercises[0].Name);
    }
}
