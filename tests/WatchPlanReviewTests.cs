using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// The watch cannot ask whether a workout's plan changes should reach later workouts, so the phone asks afterwards:
/// once, with the finish screen's own offer, about what the workout was before the finish cleared it up.
public sealed class WatchPlanReviewTests
{
    [Fact]
    public async Task A_swap_finished_on_the_watch_is_offered_once_and_reaches_only_later_workouts()
    {
        await using var rig = await PlanReviewRig.Ready();
        var finished = await rig.SwapOnWatch(1, 0, "machine");
        Assert.Null(finished.ProgramUpdates);
        Assert.Equal([finished.Id], await rig.H.Workouts.WaitingPlanReviews(default));

        var review = Assert.IsType<PlanReviewView>(await rig.Next());
        Assert.Equal(new PlanReviewWorkout(finished.Id, "Upper", finished.StartedAt), review.Workout);
        var option = Assert.Single(review.Preview.Options!);
        Assert.Equal("Bench · Swap to Machine", option.Label);
        Assert.Equal([2, 3], option.Targets.Select(target => target.Week));

        var answer = await rig.Accept(review);
        Assert.Equal(["Changed the linked exercise"], Assert.Single(answer.ProgramUpdates).Changes);
        Assert.Equal(["Bench", "Squat"], await rig.Names(1));
        Assert.Equal(["Machine", "Squat"], await rig.Names(2));
        Assert.Equal(["Machine", "Squat"], await rig.Names(3));

        Assert.Null(await rig.Next());
        Assert.Empty(await rig.H.Workouts.WaitingPlanReviews(default));
        var saved = await rig.H.Workouts.Get(finished.Id, default);
        Assert.Equal("Machine", Assert.Single(saved.ProgramUpdates!).Name);
        Assert.True(saved.Revision > finished.Revision);
    }

    [Fact]
    public async Task The_offer_is_the_one_the_phone_would_have_made_at_the_finish()
    {
        await using var rig = await PlanReviewRig.Ready();
        var session = await rig.Swap(await rig.Start(1), 0, "machine");
        // One set logged, one left, and the last set of the other exercise taken out on purpose.
        session = await rig.Save(session, (exercise, index) => index == 0
            ? PlanReviewRig.Input(exercise, exercise.Prescription, set => set == 0)
            : PlanReviewRig.Input(exercise, exercise.Prescription.Take(1).ToList(), _ => true));
        var atFinish = await rig.H.Workouts.PreviewFinishPlan(session.Id, default);

        await rig.FinishOnWatch(session);

        var later = (await rig.Next())!.Preview;
        Assert.Equal(atFinish.Changes, later.Changes);
        Assert.Equal(atFinish.Options!.Select(o => (o.Key, o.Label, string.Join(",", o.Targets))),
            later.Options!.Select(o => (o.Key, o.Label, string.Join(",", o.Targets))));
    }

    [Fact]
    public async Task What_was_never_logged_is_not_a_change_but_its_swap_and_pairing_still_are()
    {
        await using var rig = await PlanReviewRig.Ready();
        var session = await rig.Swap(await rig.Start(1), 1, "machine");
        // The swapped exercise is paired with the bench press, then skipped: the finish drops it altogether.
        session = await rig.Save(session, (exercise, index) =>
            PlanReviewRig.Input(exercise, exercise.Prescription, set => index == 0 && set == 0, $"A{index + 1}"));
        var finished = await rig.FinishOnWatch(session);
        Assert.Equal("Bench", Assert.Single(finished.Exercises).Name);
        Assert.Single(finished.Exercises[0].Sets);

        var review = (await rig.Next())!;
        Assert.Equal(["Squat · Swap to Machine", "Superset A changes"], review.Preview.Options!.Select(o => o.Label));
        await rig.Accept(review);

        var rows = await rig.Rows(2);
        Assert.Equal(["Bench", "Machine"], rows.Select(row => row.SourceName));
        Assert.Equal(["A1", "A2"], rows.Select(row => row.SequenceGroup));
        Assert.All(rows, row => Assert.Equal(2, Json.Read<List<SetPrescription>>(row.SetsJson).Count));
    }

    [Fact]
    public async Task A_second_exercise_of_the_same_name_changes_only_its_own_place()
    {
        // The shape of a real upper-body day: a top row and a back-off row of two movements, linked in some weeks only.
        await using var rig = await PlanReviewRig.Ready(4, (ids, week) => week is 1 or 3
            ? [PlanReviewRig.Row(ids, "bench", 4), PlanReviewRig.Row(ids, "bench", 1, reps: 15), PlanReviewRig.Row(ids, "pullover"), PlanReviewRig.Row(ids, "pullover", 1, reps: 15)]
            : [PlanReviewRig.Row(ids, "bench", 4, "bench"), PlanReviewRig.Row(ids, "bench", 1, "bench20", 15), PlanReviewRig.Row(ids, "pullover", 2, "pull"), PlanReviewRig.Row(ids, "pullover", 1, "pull20", 15)],
            week => week is 1 or 3 ? null : "upper");
        var session = await rig.Swap(await rig.Start(1), 1, "machine");
        await rig.FinishOnWatch(await rig.Log(await rig.Swap(session, 2, "cable")));

        var review = (await rig.Next())!;
        Assert.Equal([[2, 3, 4], [2, 3, 4]], review.Preview.Options!.Select(o => o.Targets.Select(t => t.Week!.Value).ToArray()));
        await rig.Accept(review);

        foreach (var week in new[] { 2, 3, 4 }) Assert.Equal(["Bench", "Machine", "Cable", "Pullover"], await rig.Names(week));
    }

    [Fact]
    public async Task A_finish_on_the_phone_or_without_plan_changes_leaves_nothing_to_ask()
    {
        await using var rig = await PlanReviewRig.Ready();
        await rig.FinishOnPhone(await rig.Log(await rig.Swap(await rig.Start(1), 0, "machine")));
        Assert.Equal(0, await rig.Waiting());

        await rig.FinishOnWatch(await rig.Log(await rig.Start(2)));
        Assert.Equal(0, await rig.Waiting());
        Assert.Null(await rig.Next());
    }

    [Fact]
    public async Task A_single_workout_has_no_later_workouts_to_ask_about()
    {
        await using var rig = await PlanReviewRig.Ready();
        var single = await rig.H.Templates.Create(Harness.Template("Single", PlanReviewRig.Row(rig.Ids, "bench")), null, 1, 0, default);
        var session = await rig.H.Workouts.Start(single.Id, null, default);
        await rig.FinishOnWatch(await rig.Log(await rig.Swap(session, 0, "machine")));

        Assert.Equal(0, await rig.Waiting());
    }

    [Fact]
    public async Task The_last_workout_of_a_program_is_settled_without_a_question()
    {
        await using var rig = await PlanReviewRig.Ready(1);
        await rig.SwapOnWatch(1, 0, "machine");

        Assert.Null(await rig.Next());
        Assert.Equal(0, await rig.Waiting());
    }

    [Fact]
    public async Task Closing_the_question_settles_it_for_every_device()
    {
        await using var rig = await PlanReviewRig.Ready();
        var finished = await rig.SwapOnWatch(1, 0, "machine");
        var onAnotherDevice = (await rig.Next())!;

        Assert.Empty((await rig.Close(finished.Id)).ProgramUpdates);
        Assert.Empty((await rig.Close(finished.Id)).ProgramUpdates);

        Assert.Null(await rig.Next());
        await ProgramEditRig.Refused(rig.Accept(onAnotherDevice));
        Assert.Equal(["Bench", "Squat"], await rig.Names(2));
        Assert.Equal(finished.Revision, (await rig.H.Workouts.Get(finished.Id, default)).Revision);
    }

    [Fact]
    public async Task An_answer_sent_again_after_a_lost_reply_applies_once()
    {
        await using var rig = await PlanReviewRig.Ready();
        var session = await rig.Start(1);
        session = await rig.Save(session, (exercise, index) => PlanReviewRig.Input(exercise,
            index == 0 ? [.. exercise.Prescription, Harness.Set(8, 10)] : exercise.Prescription, _ => true));
        await rig.FinishOnWatch(session);
        var review = (await rig.Next())!;
        var mutation = Guid.NewGuid();

        var first = await rig.Accept(review, mutation);
        var again = await rig.Accept(review, mutation);

        Assert.Equal(first.ProgramUpdates.Select(u => u.Name), again.ProgramUpdates.Select(u => u.Name));
        Assert.Equal(3, Json.Read<List<SetPrescription>>((await rig.Rows(2))[0].SetsJson).Count);
    }

    [Fact]
    public async Task A_watch_finish_that_syncs_twice_is_kept_once()
    {
        await using var rig = await PlanReviewRig.Ready();
        var session = await rig.Log(await rig.Swap(await rig.Start(1), 0, "machine"));
        var mutation = Guid.NewGuid();
        var at = DateTimeOffset.UtcNow;
        for (var attempt = 0; attempt < 2; attempt++)
            await rig.H.Workouts.Finish(session.Id, session.Revision, default, mutationId: mutation, finishedAt: at, askLater: true);

        Assert.Equal(1, await rig.Waiting());
        await rig.Close(session.Id);
        // A retry that arrives after the answer does not bring the question back.
        await rig.H.Workouts.Finish(session.Id, session.Revision, default, mutationId: mutation, finishedAt: at, askLater: true);
        Assert.Equal(0, await rig.Waiting());
    }
}
