using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// A workout started from the device's saved copy after its plan was edited, passed or removed somewhere else.
public sealed class PreparedWorkoutPlanChangeTests
{
    [Fact]
    public async Task An_older_copy_of_an_edited_day_keeps_its_plan_names_what_changed_and_still_completes_the_day()
    {
        await using var h = await Harness.Create();
        var (_, day) = await Block(h);
        var prepared = await h.Workouts.PrepareWorkout(day.Id, default);
        await Edit(h, day, rows => [rows[0] with { Sets = [Harness.Set(5, 5), Harness.Set(5, 5)] }, rows[1], Harness.Exercise(null, "Curl", Harness.Set(12, 15))]);

        var started = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default);

        Assert.Equal(day.Id, started.TemplateId);
        Assert.Equal(["Bench press", "Curl"], started.PlanChanges!);
        Assert.Equal(["Bench press", "Row"], started.Exercises.Select(row => row.Name));
        Assert.Equal(8, Assert.Single(started.Exercises[0].Prescription).RepMin);
        // A repeat after a lost answer says it again; the open workout itself never carries it.
        Assert.Equal(started.PlanChanges, (await h.Workouts.StartPreparedWorkout(started.Id, DateTime.UtcNow, default)).PlanChanges);
        Assert.Null((await h.Workouts.Active(default))!.PlanChanges);

        await Finish(h, started);
        Assert.Equal(ProgramDayStatus.Completed, (await h.Db.ProgramDayProgresses.AsNoTracking().SingleAsync(row => row.TemplateId == day.Id)).Status);
        // The newer plan is still what the next round of this day starts from.
        Assert.Equal([5, 5], (await h.Templates.Get(day.Id, default)).Exercises[0].Sets.Select(set => set.RepMin));
    }

    [Fact]
    public async Task An_edited_standalone_workout_is_still_completed_by_its_older_copy()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var template = await h.Templates.Create(Harness.Template("Solo workout", Harness.Exercise(null, "Row", Harness.Set(8, 10))), null, 1, 0, default);
        await h.ActiveSlot.SetTemplateActive(template.Id, true, template.Revision, default);
        var prepared = await h.Workouts.PrepareWorkout(template.Id, default);
        var spare = await h.Workouts.PrepareWorkout(template.Id, default);
        await Edit(h, template, rows => [rows[0] with { Note = "Slow on the way down" }]);

        var started = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default);
        Assert.Equal(["Row"], started.PlanChanges!);
        await Finish(h, started);

        Assert.NotNull((await h.Db.Templates.AsNoTracking().SingleAsync(row => row.Id == template.Id)).ActiveCompletedAt);
        // Done now, so another older copy stays a workout of its own.
        Assert.Null((await h.Workouts.StartPreparedWorkout(spare.Session.Id, DateTime.UtcNow, default)).TemplateId);
    }

    [Fact]
    public async Task An_edit_that_leaves_every_exercise_alone_asks_nothing_and_a_new_order_names_none()
    {
        await using var h = await Harness.Create();
        var (_, day) = await Block(h);
        var renamed = await h.Workouts.PrepareWorkout(day.Id, default);
        var reordered = await h.Workouts.PrepareWorkout(day.Id, default);
        await Edit(h, day, rows => rows, "Renamed");

        var started = await h.Workouts.StartPreparedWorkout(renamed.Session.Id, DateTime.UtcNow, default);
        Assert.Equal(day.Id, started.TemplateId);
        Assert.Null(started.PlanChanges);
        await h.Workouts.Discard(started.Id, default);

        await Edit(h, day, rows => [rows[1], rows[0]]);
        Assert.Empty((await h.Workouts.StartPreparedWorkout(reordered.Session.Id, DateTime.UtcNow, default)).PlanChanges!);
    }

    [Fact]
    public async Task A_day_passed_elsewhere_leaves_the_older_copy_as_a_workout_of_its_own()
    {
        await using var h = await Harness.Create();
        var (program, day) = await Block(h);
        var prepared = await h.Workouts.PrepareWorkout(day.Id, default);
        await Edit(h, day, rows => [rows[0]]);
        await Finish(h, await h.Workouts.Start(day.Id, null, default));

        var started = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default);

        Assert.Null(started.TemplateId);
        Assert.Null(started.ProgramId);
        Assert.Null(started.PlanChanges);
        await Finish(h, started);
        Assert.Equal(1, await h.Db.ProgramDayProgresses.CountAsync(row => row.ProgramId == program.Id && row.Status == ProgramDayStatus.Completed));
    }

    [Fact]
    public async Task A_program_removed_elsewhere_leaves_the_older_copy_as_a_workout_of_its_own()
    {
        await using var h = await Harness.Create();
        var (program, day) = await Block(h);
        var prepared = await h.Workouts.PrepareWorkout(day.Id, default);
        await h.Programs.Delete(program.Id, default);

        var started = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default);

        Assert.Null(started.TemplateId);
        Assert.Null(started.PlanChanges);
        Assert.Equal(2, started.Exercises.Count);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Finishing_an_older_copy_offers_later_days_nothing_for_an_exercise_edited_elsewhere(bool onWatch)
    {
        await using var h = await Harness.Create();
        var (_, day) = await Block(h);
        var later = await h.Db.Templates.AsNoTracking().SingleAsync(row => row.Week == 2);
        var prepared = await h.Workouts.PrepareWorkout(day.Id, default);
        foreach (var edited in new[] { day.Id, later.Id })
            await Edit(h, await h.Templates.Get(edited, default), rows => [rows[0] with { Sets = [Harness.Set(5, 5), Harness.Set(5, 5)] }, rows[1]]);
        var started = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default);

        // Both exercises get a note and a set in the workout, and are paired. Only the row nobody touched may be carried over.
        // The phone sends its own plan links with every save, and they must not bring the edited exercise back.
        var logged = await h.Workouts.Save(started.Id, new SessionInput(null, started.Exercises.Select((row, index) =>
            new SessionExerciseInput(row.ExerciseId, row.Name, "Changed here", [row.Prescription[0], row.Prescription[0]],
                [new SetInput(40, 8, 8, true, Id: row.Sets[0].Id), new SetInput(40, 8, 8, true)], SequenceGroup: $"A{index + 1}", Id: row.Id,
                SourceTemplateExerciseId: row.SourceTemplateExerciseId, SourceSlotKey: row.SourceSlotKey)).ToList(), started.Revision, Guid.NewGuid()), default);
        FinishPlanPreview preview;
        if (onWatch)
        {
            await h.Workouts.Finish(logged.Id, logged.Revision, default, askLater: true);
            preview = (await h.Workouts.NextPlanReview(default))!.Preview;
        }
        else preview = await h.Workouts.PreviewFinishPlan(logged.Id, default);

        Assert.Equal("Row", Assert.Single(preview.Edits).Name);
        Assert.DoesNotContain(preview.Options!, option => option.Key.StartsWith("pairs", StringComparison.Ordinal));
        var input = new FinishPlanUpdateInput("selected", preview.ChangesHash, preview.ProgramRevision, preview.DayRevisions,
            preview.Options!.ToDictionary(option => option.Key, option => option.Targets.Where(target => !target.Skipped).Select(target => target.Id).ToList()));
        if (onWatch) await h.Workouts.AnswerPlanReview(logged.Id, new PlanReviewAnswerInput(Guid.NewGuid(), input), default);
        else await h.Workouts.Finish(logged.Id, logged.Revision, default, planUpdate: input);

        var plan = (await h.Templates.Get(later.Id, default)).Exercises;
        Assert.Equal("", plan[0].Note);
        Assert.Equal([5, 5], plan[0].Sets.Select(set => set.RepMin));
        Assert.Equal("", plan[0].SequenceGroup);
        Assert.Equal("Changed here", plan[1].Note);
        Assert.Equal(2, plan[1].Sets.Count);
    }

    [Fact]
    public async Task Switching_to_the_newer_plan_replaces_the_older_copy_once()
    {
        await using var h = await Harness.Create();
        var (_, day) = await Block(h);
        var older = await StartOlderCopy(h, day);
        var mutation = Guid.NewGuid();

        var switched = await h.Workouts.Start(day.Id, null, default, mutation, older.Id);

        Assert.NotEqual(older.Id, switched.Id);
        Assert.Equal(5, Assert.Single(switched.Exercises[0].Prescription).RepMin);
        Assert.Equal(switched.Id, (await h.Workouts.Start(day.Id, null, default, mutation, older.Id)).Id);
        Assert.Equal(switched.Id, (await h.Db.Workouts.AsNoTracking().SingleAsync()).Id);
        await Finish(h, switched);
        Assert.Equal(ProgramDayStatus.Completed, (await h.Db.ProgramDayProgresses.AsNoTracking().SingleAsync(row => row.TemplateId == day.Id)).Status);
    }

    [Fact]
    public async Task Switching_never_drops_a_set_the_lifter_was_not_shown_or_a_workout_whose_day_cannot_start()
    {
        await using var h = await Harness.Create();
        var (_, day) = await Block(h);
        var later = await h.Db.Templates.AsNoTracking().SingleAsync(row => row.Week == 2);
        var older = await StartOlderCopy(h, day);

        async Task Kept(Guid template, Guid replaces, List<Guid>? shown = null)
        {
            var refusal = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Start(template, null, default, Guid.NewGuid(), replaces, shown));
            Assert.Equal(409, refusal.Status);
            h.Db.ChangeTracker.Clear();
            var open = (await h.Workouts.Active(default))!;
            Assert.Equal(older.Id, open.Id);
            Assert.Equal(2, open.Exercises.Count);
        }

        // Next week's day is not open yet, so the workout that was already taken out comes back with the refusal.
        await Kept(later.Id, older.Id);
        // Another workout is open than the one this device means.
        await Kept(day.Id, Guid.NewGuid());
        // Logged on the watch while the phone was still asking.
        await h.Workouts.PatchSet(older.Id, older.Exercises[0].Sets[0].Id,
            JsonSerializer.SerializeToElement(new { weightKg = 40, reps = 8, rpe = 8, done = true, revision = older.Revision, mutationId = Guid.NewGuid() }), default);
        await Kept(day.Id, older.Id);
        await Kept(day.Id, older.Id, []);
        await Kept(day.Id, older.Id, [older.Exercises[1].Sets[0].Id]);

        // Shown and agreed to: the logged set goes with the older copy.
        var switched = await h.Workouts.Start(day.Id, null, default, Guid.NewGuid(), older.Id, [older.Exercises[0].Sets[0].Id]);
        Assert.Equal(switched.Id, (await h.Db.Workouts.AsNoTracking().SingleAsync()).Id);
        Assert.All(switched.Exercises.SelectMany(row => row.Sets), set => Assert.False(set.Done));
        Assert.Equal(2, await h.Db.Sets.CountAsync());
    }

    private static async Task<SessionView> StartOlderCopy(Harness h, TemplateView day)
    {
        var prepared = await h.Workouts.PrepareWorkout(day.Id, default);
        await Edit(h, day, rows => [rows[0] with { Sets = [Harness.Set(5, 5)] }, rows[1]]);
        var older = await h.Workouts.StartPreparedWorkout(prepared.Session.Id, DateTime.UtcNow, default);
        Assert.Equal(["Bench press"], older.PlanChanges!);
        return older;
    }

    /// Two weeks of the same repeating day: a bench press and a row.
    private static async Task<(ProgramView Program, TemplateView Day)> Block(Harness h)
    {
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null));
        var bench = await h.ExerciseId("bench");
        ProgramWorkoutInput Week(int week) => new(week, "Upper", null, null,
            [Harness.Exercise(bench, "Bench press", Harness.Set(8, 8)) with { RepeatRole = "main" },
             Harness.Exercise(null, "Row", Harness.Set(8, 8)) with { RepeatRole = "row" }], RepeatGroup: "upper");
        var program = await h.Programs.Create(new ProgramInput("Block", [Week(1), Week(2)]), true, null, default);
        return (program, await h.Templates.Get((await h.Programs.Launch(default)).Next!.Id, default));
    }

    private static async Task Edit(Harness h, TemplateView day, Func<List<TemplateExerciseInput>, List<TemplateExerciseInput>> change, string? name = null)
    {
        var now = await h.Templates.Get(day.Id, default);
        var rows = now.Exercises.Select(row => new TemplateExerciseInput(row.ExerciseId, row.SourceName, row.Note, row.Sets, row.SequenceGroup,
            row.Substitutions, row.SourcePage, row.SlotKey, row.RestSeconds, row.DemoUrl, row.DemoLinks, row.RepeatRole)).ToList();
        await h.Templates.Update(day.Id, new TemplateInput(name ?? now.Name, now.Focus, now.Note, change(rows), now.Revision, null,
            now.Block, now.Phase, now.PhaseWeek), default);
    }

    private static async Task Finish(Harness h, SessionView session)
    {
        var logged = await h.Workouts.Save(session.Id, new SessionInput(null, session.Exercises.Select(row =>
            new SessionExerciseInput(row.ExerciseId, row.Name, row.Note, row.Prescription,
                row.Sets.Select(set => new SetInput(40, 8, 8, true, Id: set.Id)).ToList(), Id: row.Id)).ToList(), session.Revision, Guid.NewGuid()), default);
        await h.Workouts.Finish(logged.Id, logged.Revision, default);
    }
}
