using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// Finish-time changes follow one recurrence policy: Monday's heavy squat repeats every other week
/// and Wednesday's volume squat is a different workout day, however the movement is named.
public sealed class RecurrenceFinishTests
{
    private static ProgramWorkoutInput Day(int week, string name, string group, Guid id, string movement, string role, params SetPrescription[] sets)
        => new(week, name, "Legs", null, [Harness.Exercise(id, movement, sets) with { RepeatRole = role, RestSeconds = 120 }], RepeatGroup: group);

    private static async Task<(Harness h, ProgramView program, Guid squat, Guid dead)> SixWeeks(Harness h)
    {
        await h.SignIn();
        await h.Seed(new SeedExercise("squat", "Squat", "Quads", "Barbell", null), new SeedExercise("dead", "Deadlift", "Hamstrings", "Barbell", null));
        var squat = await h.ExerciseId("squat");
        var dead = await h.ExerciseId("dead");
        var days = new List<ProgramWorkoutInput>();
        int[] heavy = [5, 0, 4, 0, 3, 0];
        int[] volume = [10, 10, 9, 9, 8, 8];
        for (var week = 1; week <= 6; week++)
        {
            days.Add(heavy[week - 1] > 0
                ? Day(week, "Monday", "lower-a", squat, "Squat", "squat-main", Enumerable.Repeat(Harness.Set(heavy[week - 1], heavy[week - 1]), 4).ToArray())
                : Day(week, "Monday", "lower-c", dead, "Deadlift", "hinge-main", Harness.Set(5, 5)));
            days.Add(Day(week, "Wednesday", "lower-b", squat, "Squat", "squat-volume", Enumerable.Repeat(Harness.Set(volume[week - 1], volume[week - 1]), 3).ToArray()));
        }
        var program = await h.Programs.Create(new ProgramInput("Six weeks", days), true, null, default);
        return (h, program, squat, dead);
    }

    private static async Task<SessionView> EditMonday(Harness h, ProgramView program, Func<SessionExerciseView, SessionExerciseInput> edit)
    {
        var monday = program.Workouts.Single(d => d.Week == 1 && d.Name == "Monday");
        var session = await h.Workouts.Start(monday.Id, null, default);
        return await h.Workouts.Save(session.Id, new SessionInput(null, [edit(session.Exercises.Single())], session.Revision, null), default);
    }

    private static List<SetInput> Logged(SessionExerciseView e) => e.Sets.Select(s => new SetInput(100, 5, 8, true, Id: s.Id)).ToList();

    [Fact]
    public async Task Monday_rest_reaches_weeks_three_and_five_and_never_wednesday()
    {
        await using var h = await Harness.Create();
        var (_, program, squat, _) = await SixWeeks(h);
        var session = await EditMonday(h, program, e => new SessionExerciseInput(squat, e.Name, e.Note, e.Prescription, Logged(e), Id: e.Id, RestSeconds: 180));

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var rest = Assert.Single(preview.Options!, o => o.Key.EndsWith("/rest"));
        Assert.Equal(["Week 3 · Monday", "Week 5 · Monday"], rest.Targets.Where(t => t.Repeat).Select(t => string.Join(" · ", t.Label.Split(" · ").Take(2))));
        Assert.DoesNotContain(rest.Targets, t => t.Label.Contains("Wednesday"));
        Assert.Contains(rest.Excluded!, label => label.Contains("Wednesday") && label.Contains("a different workout day"));
        Assert.All(rest.Targets, t => Assert.Equal("Rest 120 sec → 180 sec", t.Change));
        Assert.DoesNotContain("squat-main", rest.Label);
    }

    [Fact]
    public async Task Editing_an_exercise_rest_timer_offers_one_choice_and_clears_range_text_on_future_days()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null));
        var bench = await h.ExerciseId("bench");
        var rangedSet = new SetPrescription(8, 10, 8, 90, null, null, null, RestText: "60–120 sec");
        var exercise = Harness.Exercise(bench, "Bench press", rangedSet, rangedSet, rangedSet) with { RepeatRole = "main", RestSeconds = null };
        var program = await h.Programs.Create(new ProgramInput("Ranged rest", [
            new(1, "Push", "Chest", null, [exercise], RepeatGroup: "push-a"),
            new(2, "Push", "Chest", null, [exercise], RepeatGroup: "push-a")
        ]), true, null, default);

        var week1 = program.Workouts.Single(d => d.Week == 1);
        var started = await h.Workouts.Start(week1.Id, null, default);
        var row = started.Exercises.Single();
        // Mirrors web/src/lib/restRules.ts withExerciseRestSeconds choosing the range's midpoint (90s).
        var updatedSets = row.Prescription.Select(set => set with { RestSeconds = 90, RestText = null, RestSource = "userEdited" }).ToList();
        var saved = await h.Workouts.Save(started.Id, new SessionInput(null, [
            new SessionExerciseInput(bench, row.Name, row.Note, updatedSets, Logged(row), Id: row.Id, RestSeconds: 90)
        ], started.Revision, null), default);

        var preview = await h.Workouts.PreviewFinishPlan(saved.Id, default);
        // The sets only carry the exercise's new rest, so the summary names the rest timer alone.
        Assert.Equal(["rest timer"], preview.Changes);
        var option = Assert.Single(preview.Options!);
        Assert.EndsWith("/rest", option.Key);
        var target = Assert.Single(option.Targets);

        var finished = await h.Workouts.Finish(saved.Id, saved.Revision, default,
            planUpdate: new FinishPlanUpdateInput("selected", preview.ChangesHash, preview.ProgramRevision, preview.DayRevisions,
                new Dictionary<string, List<Guid>> { [option.Key] = [target.Id] }));
        Assert.False(finished.Active);

        var week2 = await h.Templates.Get(program.Workouts.Single(d => d.Week == 2).Id, default);
        var futureExercise = Assert.Single(week2.Exercises);
        Assert.Equal(90, futureExercise.RestSeconds);
        Assert.All(futureExercise.Sets, set => Assert.Null(set.RestText));
    }

    [Fact]
    public async Task A_changed_rep_target_keeps_the_progression_later_weeks_plan()
    {
        await using var h = await Harness.Create();
        var (_, program, squat, _) = await SixWeeks(h);
        var session = await EditMonday(h, program, e => new SessionExerciseInput(squat, e.Name, e.Note,
            [e.Prescription[0] with { RepMin = 6, RepMax = 6 }, .. e.Prescription.Skip(1)], Logged(e), Id: e.Id));

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var reps = Assert.Single(preview.Options!, o => o.Key.EndsWith("/reps"));
        Assert.All(reps.Targets, t => Assert.True(t.Skipped));
        Assert.Contains("progression", reps.Targets[0].Reason ?? "");
        Assert.Contains("4 reps", reps.Targets[0].Change);
    }

    [Fact]
    public async Task A_mislabelled_different_movement_is_never_a_confirmed_repeat()
    {
        await using var h = await Harness.Create();
        var (_, program, squat, _) = await SixWeeks(h);
        // An import that labelled week 3's Monday deadlift as the squat: the row is renamed underneath the link.
        var week3 = program.Workouts.Single(d => d.Week == 3 && d.Name == "Monday");
        var row = await h.Db.TemplateExercises.SingleAsync(r => r.TemplateId == week3.Id);
        row.SourceName = "Deadlift";
        await h.Db.SaveChangesAsync();
        var session = await EditMonday(h, program, e => new SessionExerciseInput(squat, e.Name, "Brace", e.Prescription, Logged(e), Id: e.Id));

        var note = Assert.Single((await h.Workouts.PreviewFinishPlan(session.Id, default)).Options!, o => o.Key.EndsWith("/note"));
        Assert.DoesNotContain(note.Targets, t => t.Id == row.Id);
        Assert.Contains(note.Excluded!, label => label.Contains("different movement"));
    }

    [Fact]
    public async Task A_queued_movement_wide_scope_finishes_without_changing_the_program()
    {
        await using var h = await Harness.Create();
        var (_, program, squat, _) = await SixWeeks(h);
        var session = await EditMonday(h, program, e => new SessionExerciseInput(squat, e.Name, "Brace", e.Prescription, Logged(e), Id: e.Id));
        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);

        var saved = await h.Workouts.Finish(session.Id, session.Revision, default,
            planUpdate: new FinishPlanUpdateInput("program", preview.ChangesHash, preview.ProgramRevision, preview.DayRevisions));

        Assert.False(saved.Active);
        Assert.Empty(saved.ProgramUpdates ?? []);
        Assert.DoesNotContain(await h.Db.TemplateExercises.Select(r => r.Note).ToListAsync(), note => note == "Brace");
    }

    [Fact]
    public async Task Ambiguous_links_are_refused_on_save_with_a_readable_reason()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("squat", "Squat", "Quads", "Barbell", null), new SeedExercise("dead", "Deadlift", "Hamstrings", "Barbell", null));
        var squat = await h.ExerciseId("squat");
        var dead = await h.ExerciseId("dead");
        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Programs.Create(new ProgramInput("Mislabelled", [
            Day(1, "Monday", "lower", squat, "Squat", "main", Harness.Set(5, 5)),
            Day(1, "Wednesday", "lower", dead, "Deadlift", "main", Harness.Set(5, 5))
        ]), true, null, default));
        Assert.Equal(422, failure.Status);
        Assert.Contains("different exercises", failure.Message);
    }

    [Fact]
    public void An_imported_draft_loses_only_its_ambiguous_links()
    {
        DraftExercise Row(string name, string? role) => new(Guid.NewGuid(), name, null, null, [], RepeatRole: role);
        DraftWorkout Workout(int week, string group, params DraftExercise[] rows) => new(Guid.NewGuid(), week, "Day", null, null, rows.ToList(), RepeatGroup: group);
        var days = RepeatLinks.Untangle([
            Workout(1, "lower", Row("Squat", "main"), Row("Lunge", "acc"), Row("Split squat", "acc")),
            Workout(2, "lower", Row("Squat", "main")),
            Workout(3, "lower", Row("Deadlift", "main"))
        ]);
        Assert.Equal("main", days[0].Exercises[0].RepeatRole);
        Assert.Null(days[0].Exercises[1].RepeatRole);
        Assert.Null(days[0].Exercises[2].RepeatRole);
        Assert.Equal("main", days[1].Exercises[0].RepeatRole);
        Assert.Null(days[2].Exercises[0].RepeatRole);
    }

    [Fact]
    public async Task A_single_day_save_keeps_or_changes_the_repeat_group_and_survives_reload()
    {
        await using var h = await Harness.Create();
        var (_, program, _, _) = await SixWeeks(h);
        var day = await h.Templates.Get(program.Workouts.Single(d => d.Week == 2 && d.Name == "Wednesday").Id, default);
        TemplateInput Input(TemplateView view, string? group) => new(view.Name, view.Focus, view.Note,
            view.Exercises.Select(e => new TemplateExerciseInput(e.ExerciseId, e.SourceName, e.Note, e.Sets, e.SequenceGroup, e.Substitutions,
                e.SourcePage, e.SlotKey, e.RestSeconds, e.DemoUrl, e.DemoLinks, e.RepeatRole)).ToList(),
            view.Revision, Guid.NewGuid(), view.Block, view.Phase, view.PhaseWeek, view.IsRestDay, group);

        var kept = await h.Templates.Update(day.Id, Input(day, null), default);
        Assert.Equal("lower-b", (await h.Templates.Get(day.Id, default)).RepeatGroup);
        await h.Templates.Update(day.Id, Input(kept, "lower-b2"), default);
        Assert.Equal("lower-b2", (await h.Templates.Get(day.Id, default)).RepeatGroup);
    }

    [Fact]
    public void Known_set_identities_read_a_removal_and_an_addition_as_exactly_that()
    {
        Guid? a = Guid.NewGuid(), b = Guid.NewGuid(), c = Guid.NewGuid(), added = Guid.NewGuid();
        Assert.Equal([0], WorkoutService.KnownRemovals([a, b, c], [b, c, added])!.ToArray());
        Assert.Null(WorkoutService.KnownRemovals([a, b, c], [c, b]));
        Assert.Null(WorkoutService.KnownRemovals([a, null, c], [a, c]));

        SetPrescription Set(int reps) => new(reps, reps, null, 90, null, null, null);
        var delta = PrescriptionDelta.Between([Set(8), Set(8), Set(8)], [Set(8), Set(8), Set(12)], planned: true, knownRemovals: new([0]));
        Assert.Equal(0, Assert.Single(delta.Removed).Index);
        Assert.Equal(12, Assert.Single(delta.Appended).RepMin);
        Assert.Empty(delta.Patches);
    }
}
