using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// What may happen between a finish on the watch and the phone being opened.
public sealed class WatchPlanReviewLaterTests
{
    [Fact]
    public async Task Nothing_is_asked_during_the_next_workout_and_its_day_is_left_as_it_was_trained()
    {
        await using var rig = await PlanReviewRig.Ready();
        await rig.SwapOnWatch(1, 0, "machine");
        var before = (await rig.Next())!;
        var open = await rig.Start(2);

        Assert.Null(await rig.Next());
        Assert.Equal(1, await rig.Waiting());
        await ProgramEditRig.Refused(rig.Accept(before));

        await rig.FinishOnPhone(await rig.Log(open));
        var after = (await rig.Next())!;
        Assert.Equal([3], Assert.Single(after.Preview.Options!).Targets.Select(target => target.Week));
        await rig.Accept(after);
        Assert.Equal(["Bench", "Squat"], await rig.Names(2));
        Assert.Equal(["Machine", "Squat"], await rig.Names(3));
    }

    [Fact]
    public async Task Workouts_already_changed_by_hand_are_left_out()
    {
        await using var rig = await PlanReviewRig.Ready();
        await rig.SwapOnWatch(1, 0, "machine");
        await rig.Edit(2, (row, at) => at == 0 ? row with { ExerciseId = rig.Ids["machine"], SourceName = "Machine" } : row);

        Assert.Equal([3], Assert.Single((await rig.Next())!.Preview.Options!).Targets.Select(target => target.Week));
        await rig.Edit(3, (row, at) => at == 0 ? row with { ExerciseId = rig.Ids["machine"], SourceName = "Machine" } : row);

        Assert.Null(await rig.Next());
        Assert.Equal(0, await rig.Waiting());
    }

    [Fact]
    public async Task A_set_added_by_hand_meanwhile_is_not_added_a_second_time()
    {
        await using var rig = await PlanReviewRig.Ready(4, (ids, week) => [PlanReviewRig.Row(ids, "bench", 2, reps: week == 3 ? 5 : 8)]);
        var session = await rig.Start(1);
        await rig.FinishOnWatch(await rig.Save(session, (exercise, _) =>
            PlanReviewRig.Input(exercise, [.. exercise.Prescription, Harness.Set(8, 10)], _ => true)));
        // Week 2 gets the same set by hand, and week 3 one of its own.
        await rig.Edit(2, (row, _) => row with { Sets = [.. row.Sets, Harness.Set(8, 10)] });
        await rig.Edit(3, (row, _) => row with { Sets = [.. row.Sets, Harness.Set(5, 7)] });

        var review = (await rig.Next())!;
        Assert.Equal([4], Assert.Single(review.Preview.Options!).Targets.Select(target => target.Week));
        await rig.Accept(review);
        foreach (var week in new[] { 2, 3, 4 })
            Assert.Equal(3, Json.Read<List<SetPrescription>>((await rig.Rows(week))[0].SetsJson).Count);
    }

    [Fact]
    public async Task A_program_changed_while_the_question_is_open_is_reviewed_again()
    {
        await using var rig = await PlanReviewRig.Ready();
        await rig.SwapOnWatch(1, 0, "machine");
        var shown = (await rig.Next())!;
        await rig.Edit(3, (row, at) => at == 1 ? row with { RestSeconds = 200 } : row);

        await ProgramEditRig.Refused(rig.Accept(shown));
        Assert.Equal(["Bench", "Squat"], await rig.Names(2));

        await rig.Accept((await rig.Next())!);
        Assert.Equal(["Machine", "Squat"], await rig.Names(2));
        Assert.Equal(200, (await rig.Rows(3))[1].RestSeconds);
    }

    [Theory]
    [InlineData("deleted")]
    [InlineData("moved to the library")]
    public async Task A_program_that_is_gone_settles_the_question(string change)
    {
        await using var rig = await PlanReviewRig.Ready();
        await rig.SwapOnWatch(1, 0, "machine");
        var program = await rig.H.Programs.Get(rig.Program.Id, default);
        if (change == "deleted") await rig.H.Programs.Delete(program.Id, default);
        else await rig.H.Programs.SetActive(program.Id, false, program.Revision, default);

        Assert.Null(await rig.Next());
        Assert.Equal(0, await rig.Waiting());
    }

    [Fact]
    public async Task A_restarted_program_still_takes_the_changes_in_its_later_workouts()
    {
        await using var rig = await PlanReviewRig.Ready();
        await rig.SwapOnWatch(1, 0, "machine");
        var program = await rig.H.Programs.Get(rig.Program.Id, default);
        await rig.H.Programs.Restart(program.Id, program.Revision, default);

        await rig.Accept((await rig.Next())!);
        Assert.Equal(["Bench", "Squat"], await rig.Names(1));
        Assert.Equal(["Machine", "Squat"], await rig.Names(2));
        Assert.Equal(["Machine", "Squat"], await rig.Names(3));
    }

    [Fact]
    public async Task Of_several_waiting_the_newest_is_asked_first_and_its_choice_stands()
    {
        await using var rig = await PlanReviewRig.Ready(4);
        var first = await rig.SwapOnWatch(1, 0, "machine");
        var second = await rig.SwapOnWatch(2, 0, "cable");
        Assert.Equal([second.Id, first.Id], await rig.H.Workouts.WaitingPlanReviews(default));

        var newest = (await rig.Next())!;
        Assert.Equal(second.Id, newest.Workout.Id);
        await rig.Accept(newest);

        // The bench press of the older swap is gone from every later workout, so there is nothing left to ask.
        Assert.Null(await rig.Next());
        Assert.Equal(0, await rig.Waiting());
        Assert.Equal(["Cable", "Squat"], await rig.Names(3));
    }

    [Fact]
    public async Task Leaving_the_newest_alone_still_asks_about_the_one_before_it()
    {
        await using var rig = await PlanReviewRig.Ready(4);
        var first = await rig.SwapOnWatch(1, 0, "machine");
        var second = await rig.SwapOnWatch(2, 1, "cable");
        await rig.Close(second.Id);

        var older = (await rig.Next())!;
        Assert.Equal(first.Id, older.Workout.Id);
        // Week 2 has been trained since.
        Assert.Equal([3, 4], Assert.Single(older.Preview.Options!).Targets.Select(target => target.Week));
    }

    [Fact]
    public async Task The_same_set_added_in_two_workouts_reaches_later_ones_once()
    {
        await using var rig = await PlanReviewRig.Ready(4, (ids, week) => [PlanReviewRig.Row(ids, "bench", 2, reps: 4 + week)]);
        foreach (var week in new[] { 1, 2 })
            await rig.FinishOnWatch(await rig.Save(await rig.Start(week), (exercise, _) =>
                PlanReviewRig.Input(exercise, [.. exercise.Prescription, Harness.Set(8, 10)], _ => true)));

        await rig.Accept((await rig.Next())!);

        Assert.Null(await rig.Next());
        Assert.Equal(3, Json.Read<List<SetPrescription>>((await rig.Rows(3))[0].SetsJson).Count);
    }

    [Fact]
    public async Task Deleting_the_workout_from_history_takes_its_question_along()
    {
        await using var rig = await PlanReviewRig.Ready();
        var finished = await rig.SwapOnWatch(1, 0, "machine");
        await rig.H.Workouts.DeleteFromHistory(finished.Id, default);

        rig.H.Db.ChangeTracker.Clear();
        Assert.Equal(0, await rig.Waiting());
        Assert.Null(await rig.Next());
    }

    [Fact]
    public async Task An_exercise_archived_meanwhile_is_no_longer_offered()
    {
        await using var rig = await PlanReviewRig.Ready();
        var custom = new CustomExercise { UserId = rig.H.Db.CurrentUser!.Value, Name = "Homemade press", Muscle = "Chest", Equipment = "Barbell" };
        rig.H.Db.CustomExercises.Add(custom);
        await rig.H.Db.SaveChangesAsync();
        rig.Ids["homemade press"] = custom.Id;
        await rig.SwapOnWatch(1, 0, "homemade press");
        Assert.NotNull(await rig.Next());

        custom.Archived = true;
        await rig.H.Db.SaveChangesAsync();
        Assert.Null(await rig.Next());
    }

    [Fact]
    public async Task A_question_nobody_opened_in_two_weeks_is_dropped()
    {
        await using var rig = await PlanReviewRig.Ready();
        await rig.SwapOnWatch(1, 0, "machine");
        var review = await rig.H.Db.WorkoutPlanReviews.SingleAsync();
        review.CreatedAt = DateTime.UtcNow.AddDays(-WorkoutPlanReview.AskWithinDays).AddMinutes(-1);
        await rig.H.Db.SaveChangesAsync();

        Assert.Empty(await rig.H.Workouts.WaitingPlanReviews(default));
        Assert.Null(await rig.Next());
        await rig.H.Retention().SweepExpired(default);
        Assert.Equal(0, await rig.Waiting());
    }

    [Fact]
    public async Task Another_account_neither_sees_nor_answers_it()
    {
        await using var rig = await PlanReviewRig.Ready();
        var finished = await rig.SwapOnWatch(1, 0, "machine");
        var review = (await rig.Next())!;
        await rig.H.SignIn("bob");

        Assert.Empty(await rig.H.Workouts.WaitingPlanReviews(default));
        Assert.Null(await rig.Next());
        await ProgramEditRig.Refused(rig.Accept(review));
        Assert.Equal(1, await rig.H.Db.WorkoutPlanReviews.IgnoreQueryFilters().CountAsync(row => row.Id == finished.Id));
    }
}
