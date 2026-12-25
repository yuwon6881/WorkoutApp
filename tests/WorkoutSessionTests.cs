using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public class WorkoutSessionTests
{
    private static async Task<(Harness h, Guid templateId, Guid benchId)> Ready()
    {
        var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null));
        var benchId = await h.ExerciseId("bench");
        var template = await h.Templates.Create(
            Harness.Template("Push", Harness.Exercise(benchId, "Bench press", Harness.Set(8, 10), Harness.Set(8, 10))), null, 1, 0, default);
        return (h, template.Id, benchId);
    }

    [Fact] public async Task Only_one_workout_can_be_active_at_a_time()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        await h.Workouts.Start(templateId, null, default);
        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Start(templateId, null, default));
        Assert.Equal(409, failure.Status);
    }

    [Fact] public async Task A_started_workout_carries_the_plan_without_marking_anything_complete()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        var exercise = Assert.Single(session.Exercises);
        Assert.Equal("Bench press", exercise.Name);
        Assert.Equal(2, exercise.Sets.Count);
        Assert.All(exercise.Sets, s => Assert.False(s.Done));
        Assert.All(exercise.Sets, s => Assert.Null(s.Rpe));
        Assert.Equal(0, session.CompletedSets);
        Assert.Null(session.VolumeKg);
    }

    [Fact] public async Task A_set_patch_updates_only_the_changed_set_and_honors_session_revision()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        var set = session.Exercises.Single().Sets.First();
        using var payload = JsonDocument.Parse($"{{\"revision\":{session.Revision},\"weightKg\":65,\"reps\":9,\"rpe\":8,\"done\":true,\"mutationId\":\"{Guid.NewGuid()}\"}}");
        var patched = await h.Workouts.PatchSet(session.Id, set.Id, payload.RootElement.Clone(), default);
        var changed = patched.Exercises.Single().Sets.Single(item => item.Id == set.Id);
        Assert.Equal(65, changed.WeightKg);
        Assert.Equal(9, changed.Reps);
        Assert.True(changed.Done);
        Assert.Equal(session.Revision + 1, patched.Revision);

        using var stale = JsonDocument.Parse($"{{\"revision\":{session.Revision},\"reps\":10}} ");
        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.PatchSet(session.Id, set.Id, stale.RootElement.Clone(), default));
        Assert.Equal(409, failure.Status);
    }

    [Fact] public async Task Replaying_a_set_patch_acknowledges_before_the_stale_revision_check()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        var exercise = Assert.Single(session.Exercises);
        var firstSet = exercise.Sets[0];
        var secondSet = exercise.Sets[1];
        var firstMutation = Guid.NewGuid();
        using var firstPayload = JsonDocument.Parse($"{{\"revision\":{session.Revision},\"reps\":9,\"mutationId\":\"{firstMutation}\"}}");
        var first = await h.Workouts.PatchSet(session.Id, firstSet.Id, firstPayload.RootElement.Clone(), default);

        using var secondPayload = JsonDocument.Parse($"{{\"revision\":{first.Revision},\"reps\":10,\"mutationId\":\"{Guid.NewGuid()}\"}}");
        var latest = await h.Workouts.PatchSet(session.Id, secondSet.Id, secondPayload.RootElement.Clone(), default);

        // Object property order does not change the request fingerprint, and the old revision
        // is intentionally retained because this is the exact request whose response was lost.
        using var retryPayload = JsonDocument.Parse($"{{\"mutationId\":\"{firstMutation}\",\"reps\":9,\"revision\":{session.Revision}}}");
        var replay = await h.Workouts.PatchSet(session.Id, firstSet.Id, retryPayload.RootElement.Clone(), default);
        Assert.Equal(latest.Revision, replay.Revision);
        Assert.Equal(9, replay.Exercises.Single().Sets[0].Reps);
        Assert.Equal(10, replay.Exercises.Single().Sets[1].Reps);

        using var reusedId = JsonDocument.Parse($"{{\"revision\":{session.Revision},\"reps\":8,\"mutationId\":\"{firstMutation}\"}}");
        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.PatchSet(session.Id, firstSet.Id, reusedId.RootElement.Clone(), default));
        Assert.Equal(409, failure.Status);
    }

    [Fact] public async Task Session_save_preserves_the_ids_of_added_exercises_and_sets()
    {
        var (h, _, benchId) = await Ready();
        await using var cleanup = h;
        var session = await h.Workouts.Start(null, "Extra exercises", default);
        var exerciseId = Guid.NewGuid();
        var setId = Guid.NewGuid();
        var exercise = new SessionExerciseInput(benchId, "Bench press", null, [Harness.Set(8, 10)],
            [new SetInput(null, null, null, false, Id: setId)], Id: exerciseId);
        var saved = await h.Workouts.Save(session.Id, new SessionInput(null, [exercise], session.Revision, null), default);
        var row = Assert.Single(saved.Exercises);
        Assert.Equal(exerciseId, row.Id);
        Assert.Equal(setId, Assert.Single(row.Sets).Id);
        var swapped = await h.Workouts.Swap(session.Id,
            new SessionSubstitutionInput(exerciseId, null, "Replacement", saved.Revision, Guid.NewGuid()), default);
        Assert.Equal("Replacement", Assert.Single(swapped.Exercises).Name);
    }

    [Fact] public async Task An_empty_workout_is_built_set_by_set_and_finishes_once_a_working_set_is_logged()
    {
        var (h, _, benchId) = await Ready();
        await using var cleanup = h;
        var session = await h.Workouts.Start(null, "Evening workout", default, Guid.NewGuid());
        Assert.True(session.Active);
        Assert.Null(session.TemplateId);
        Assert.Null(session.ProgramId);
        Assert.Equal("Evening workout", session.Name);
        Assert.Empty(session.Exercises);
        var refused = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Finish(session.Id, session.Revision, default));
        Assert.Contains("working set", refused.Message);

        // An added library exercise has no targets: one untargeted plan row per set, as the web's
        // unplannedPrescription sends. The lifter adds sets and types each one.
        var unplanned = new SetPrescription(null, null, null, 90, null, null, null);
        var exerciseId = Guid.NewGuid();
        var (first, second, third) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        var built = await h.Workouts.Save(session.Id, new SessionInput(null, [new SessionExerciseInput(benchId, "Bench press", null, [unplanned, unplanned, unplanned],
            [new SetInput(60, 8, null, false, Id: first), new SetInput(60, 8, null, false, Id: second), new SetInput(65, 6, null, false, Id: third)],
            Id: exerciseId)], session.Revision, null), default);
        Assert.Equal([60.0, 60.0, 65.0], Assert.Single(built.Exercises).Sets.Select(set => set.WeightKg!.Value));

        // Removing a set and logging the others keeps the typed reps and weight per set.
        var logged = await h.Workouts.Save(session.Id, new SessionInput(null, [new SessionExerciseInput(benchId, "Bench press", null, [unplanned, unplanned],
            [new SetInput(60, 10, null, true, Id: first), new SetInput(65, 6, null, true, Id: third)], Id: exerciseId)], built.Revision, null), default);
        var sets = Assert.Single(logged.Exercises).Sets;
        Assert.Equal([first, third], sets.Select(set => set.Id));
        Assert.Equal([10, 6], sets.Select(set => set.Reps!.Value));

        var finished = await h.Workouts.Finish(session.Id, logged.Revision, default);
        Assert.False(finished.Active);
        Assert.Equal(2, Assert.Single(finished.Exercises).Sets.Count(set => set.Done));
    }

    [Fact] public async Task Adding_an_exercise_to_a_blank_workout_returns_pr_baselines_without_prefilling_sets()
    {
        var (h, _, benchId) = await Ready();
        await using var cleanup = h;
        var unplanned = new SetPrescription(null, null, null, 90, null, null, null);
        SessionExerciseInput Bench(params SetInput[] sets) => new(benchId, "Bench press", null, [unplanned], [.. sets]);

        var prior = await h.Workouts.Start(null, "First blank workout", default);
        var logged = await h.Workouts.Save(prior.Id, new SessionInput(null, [Bench(new SetInput(60, 5, 8, true))], prior.Revision, null), default);
        await h.Workouts.Finish(prior.Id, logged.Revision, default);

        var current = await h.Workouts.Start(null, "Second blank workout", default);
        var added = await h.Workouts.Save(current.Id, new SessionInput(null, [Bench()], current.Revision, null), default);
        Assert.Empty(CheckBaseline(added).Sets);

        var exercise = Bench(new SetInput(null, null, null, false)) with { Id = added.Exercises.Single().Id };
        var draft = await h.Workouts.Save(current.Id, new SessionInput(null, [exercise], added.Revision, null), default);
        foreach (var active in new[] { draft, (await h.Workouts.Active(default))! })
        {
            var set = Assert.Single(CheckBaseline(active).Sets);
            Assert.False(set.Done);
            Assert.Null(set.Suggestion);
            Assert.Null(set.WeightKg);
            Assert.Null(set.Reps);
            Assert.Null(set.Rpe);
            Assert.Null(set.Rir);
        }

        var row = draft.Exercises.Single();
        var improved = exercise with { Sets = [new SetInput(60, 6, 8, true, Id: row.Sets.Single().Id)] };
        var saved = await h.Workouts.Save(current.Id, new SessionInput(null, [improved], draft.Revision, null), default);
        CheckBaseline(saved);
        var finished = await h.Workouts.Finish(current.Id, saved.Revision, default);
        var finishedRow = Assert.Single(finished.Exercises);
        Assert.Null(finishedRow.PreviousBestE1rmKg);
        Assert.Null(finishedRow.PreviousRepRecords);
        Assert.Equal("both", Assert.Single(finishedRow.Sets).PrKind);

        SessionExerciseView CheckBaseline(SessionView session)
        {
            Assert.True(session.Active);
            Assert.Null(session.TemplateId);
            Assert.Null(session.ProgramId);
            var addedRow = Assert.Single(session.Exercises);
            Assert.Null(addedRow.Progression);
            Assert.Equal(74, addedRow.PreviousBestE1rmKg!.Value, 3);
            Assert.Equal(new PreviousRepRecord(LoadModels.External, ResistanceModes.External, 60, 5),
                Assert.Single(addedRow.PreviousRepRecords!));
            return addedRow;
        }
    }

    [Fact] public async Task Swapping_an_exercise_in_a_blank_workout_keeps_sets_manual_while_returning_pr_baselines()
    {
        var (h, _, benchId) = await Ready();
        await using var cleanup = h;
        await h.Seed(
            new SeedExercise("row", "Barbell row", "Back", "Barbell", null),
            new SeedExercise("carry", "Farmer carry", "Core", "Dumbbell", null, TrackingMode: TrackingModes.Duration));
        var rowId = await h.ExerciseId("row");
        var carryId = await h.ExerciseId("carry");
        var unplanned = new SetPrescription(null, null, null, null, null, null, null);

        var prior = await h.Workouts.Start(null, "Prior blank workout", default);
        var priorSaved = await h.Workouts.Save(prior.Id, new SessionInput(null, [
            new SessionExerciseInput(rowId, "Barbell row", null, [unplanned], [new SetInput(70, 8, 8, true)]),
            new SessionExerciseInput(carryId, "Farmer carry", null, [unplanned], [new SetInput(24, null, null, true, DurationSeconds: 45)])
        ], prior.Revision, null), default);
        await h.Workouts.Finish(prior.Id, priorSaved.Revision, default);

        var current = await h.Workouts.Start(null, "Manual blank workout", default);
        var withBench = await h.Workouts.Save(current.Id, new SessionInput(null, [
            new SessionExerciseInput(benchId, "Bench press", null, [unplanned], [new SetInput(null, null, null, false)])
        ], current.Revision, null), default);
        var slotId = Assert.Single(withBench.Exercises).Id;

        var swappedRow = await h.Workouts.Swap(current.Id, new SessionSubstitutionInput(slotId, rowId, "Barbell row", withBench.Revision, Guid.NewGuid()), default);
        var rowExercise = Assert.Single(swappedRow.Exercises);
        Assert.Null(rowExercise.Progression);
        Assert.NotNull(rowExercise.PreviousBestE1rmKg);
        Assert.NotEmpty(rowExercise.PreviousRepRecords!);
        var rowSet = Assert.Single(rowExercise.Sets);
        Assert.Null(rowSet.Suggestion);
        Assert.Null(rowSet.WeightKg);
        Assert.Null(rowSet.Reps);
        Assert.Null(rowSet.Rpe);
        Assert.Null(rowSet.Rir);

        var swappedTimed = await h.Workouts.Swap(current.Id, new SessionSubstitutionInput(slotId, carryId, "Farmer carry", swappedRow.Revision, Guid.NewGuid()), default);
        var timedExercise = Assert.Single(swappedTimed.Exercises);
        Assert.Null(timedExercise.Progression);
        var timedSet = Assert.Single(timedExercise.Sets);
        Assert.Null(timedSet.Suggestion);
        Assert.Null(timedSet.WeightKg);
        Assert.Null(timedSet.Reps);
        Assert.Null(timedSet.DurationSeconds);
    }

    [Fact] public async Task A_planned_workout_that_loses_its_plan_links_stays_planned_and_keeps_swap_suggestions()
    {
        var (h, templateId, benchId) = await Ready();
        await using var cleanup = h;
        await h.Seed(new SeedExercise("row", "Barbell row", "Back", "Barbell", null));
        var rowId = await h.ExerciseId("row");
        var unplanned = new SetPrescription(null, null, null, null, null, null, null);

        var blank = await h.Workouts.Start(null, "Prior blank workout", default);
        Assert.True(blank.Manual);
        var priorSaved = await h.Workouts.Save(blank.Id, new SessionInput(null, [
            new SessionExerciseInput(rowId, "Barbell row", null, [unplanned], [new SetInput(70, 8, 8, true)])
        ], blank.Revision, null), default);
        await h.Workouts.Finish(blank.Id, priorSaved.Revision, default);

        var planned = await h.Workouts.Start(templateId, null, default);
        Assert.False(planned.Manual);
        // The program or day was deleted or edited elsewhere while this workout was open.
        var stored = await h.Db.Workouts.SingleAsync(row => row.Id == planned.Id);
        stored.TemplateId = null;
        stored.ProgramId = null;
        await h.Db.SaveChangesAsync();
        var orphaned = (await h.Workouts.Active(default))!;
        Assert.Null(orphaned.TemplateId);
        Assert.False(orphaned.Manual);

        var slotId = Assert.Single(orphaned.Exercises).Id;
        var swapped = await h.Workouts.Swap(planned.Id, new SessionSubstitutionInput(slotId, rowId, "Barbell row", orphaned.Revision, Guid.NewGuid()), default);
        var set = Assert.Single(swapped.Exercises).Sets.First(row => !row.Done);
        Assert.NotNull(set.WeightKg);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Full_save_reports_an_id_already_used_in_another_workout(bool reuseSet)
    {
        var (h, templateId, benchId) = await Ready();
        await using var cleanup = h;
        var old = await h.Workouts.Start(templateId, null, default);
        var oldExercise = Assert.Single(old.Exercises);
        var stored = await h.Db.Workouts.SingleAsync(row => row.Id == old.Id);
        stored.Active = false;
        stored.FinishedAt = DateTime.UtcNow;
        await h.Db.SaveChangesAsync();
        var session = await h.Workouts.Start(null, "New workout", default);
        var input = new SessionExerciseInput(benchId, "Bench press", null, [Harness.Set(8, 10)],
            [new SetInput(null, null, null, false, Id: reuseSet ? oldExercise.Sets[0].Id : Guid.NewGuid())],
            Id: reuseSet ? Guid.NewGuid() : oldExercise.Id);

        var error = await Assert.ThrowsAsync<DomainException>(() =>
            h.Workouts.Save(session.Id, new SessionInput(null, [input], session.Revision, null), default));

        Assert.Equal(422, error.Status);
        Assert.Contains(reuseSet ? "set ID" : "exercise ID", error.Message);
        Assert.Contains("another workout", error.Message);
        Assert.Empty((await h.Workouts.Get(session.Id, default)).Exercises);
    }

    [Fact] public async Task Full_save_can_commit_a_rest_for_browsers_without_recovery_storage()
    {
        var (h, _, _) = await Ready();
        await using var cleanup = h;
        var session = await h.Workouts.Start(null, "Rest fallback", default);
        var generation = Guid.NewGuid().ToString();
        var input = new SessionInput("Note", [], session.Revision, Guid.NewGuid(),
            new WorkoutRestMutationInput(null, null, "start", Seconds: 40, Generation: generation));

        var saved = await h.Workouts.Save(session.Id, input, default);
        var replay = await h.Workouts.Save(session.Id, input, default);

        Assert.Equal("Note", saved.Note);
        Assert.Equal(generation, saved.Rest?.Generation);
        Assert.Equal(saved.Rest, replay.Rest);
        Assert.Equal(saved.Revision, replay.Revision);
    }

    [Fact] public async Task Replaying_a_full_session_save_does_not_replace_newer_session_state()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        var exercise = Assert.Single(session.Exercises);
        var input = new SessionInput("First note",
            [new SessionExerciseInput(exercise.ExerciseId, exercise.Name, null, exercise.Prescription,
                exercise.Sets.Select(set => new SetInput(set.WeightKg, set.Reps, set.Rpe, set.Done, set.Warmup,
                    set.ResistanceMode, set.Id)).ToList(),
                SequenceGroup: exercise.SequenceGroup, Substitutions: [], LoadModel: exercise.LoadModel, Id: exercise.Id,
                SourceTemplateExerciseId: exercise.SourceTemplateExerciseId, SourceSlotKey: exercise.SourceSlotKey,
                SourcePhaseId: exercise.SourcePhaseId, SourcePage: exercise.SourcePage)], session.Revision, Guid.NewGuid());
        var saved = await h.Workouts.Save(session.Id, input, default);

        var set = saved.Exercises.Single().Sets[0];
        using var newerPayload = JsonDocument.Parse($"{{\"revision\":{saved.Revision},\"reps\":9,\"mutationId\":\"{Guid.NewGuid()}\"}}");
        var latest = await h.Workouts.PatchSet(session.Id, set.Id, newerPayload.RootElement.Clone(), default);

        var replay = await h.Workouts.Save(session.Id, input, default);
        Assert.Equal(latest.Revision, replay.Revision);
        Assert.Equal("First note", replay.Note);
        Assert.Equal(9, replay.Exercises.Single().Sets[0].Reps);
    }

    [Fact] public async Task An_edited_exercise_note_keeps_the_note_the_workout_started_with()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        var exercise = Assert.Single(session.Exercises);
        Assert.Equal(exercise.Note, exercise.StartNote);

        var saved = await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(exercise.ExerciseId, exercise.Name, "Changed cue", exercise.Prescription,
                exercise.Sets.Select(set => new SetInput(set.WeightKg, set.Reps, set.Rpe, set.Done, set.Warmup,
                    set.ResistanceMode, set.Id)).ToList(),
                SequenceGroup: exercise.SequenceGroup, Substitutions: [], LoadModel: exercise.LoadModel, Id: exercise.Id,
                SourceTemplateExerciseId: exercise.SourceTemplateExerciseId, SourceSlotKey: exercise.SourceSlotKey,
                SourcePhaseId: exercise.SourcePhaseId, SourcePage: exercise.SourcePage)], session.Revision, Guid.NewGuid()), default);

        var edited = saved.Exercises.Single();
        Assert.Equal("Changed cue", edited.Note);
        Assert.Equal(exercise.Note, edited.StartNote);
    }

    [Fact] public async Task Pause_and_resume_keep_ordered_durable_timing_and_exact_retries()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        var startedAt = DateTime.UtcNow.AddHours(-1);
        var row = await h.Db.Workouts.SingleAsync(workout => workout.Id == session.Id);
        row.StartedAt = startedAt;
        await h.Db.SaveChangesAsync();

        var pausedAt = startedAt.AddMinutes(20);
        var pauseInput = new WorkoutTimingInput(session.Revision, Guid.NewGuid(), new DateTimeOffset(pausedAt, TimeSpan.Zero));
        var paused = await h.Workouts.Pause(session.Id, pauseInput, default);
        Assert.Equal(pausedAt, paused.PausedAt);
        Assert.Equal(0, paused.PausedSeconds);

        var replayedPause = await h.Workouts.Pause(session.Id, pauseInput, default);
        Assert.Equal(paused.Revision, replayedPause.Revision);

        var resumedAt = pausedAt.AddSeconds(30);
        var resumeInput = new WorkoutTimingInput(paused.Revision, Guid.NewGuid(), new DateTimeOffset(resumedAt, TimeSpan.Zero));
        var resumed = await h.Workouts.Resume(session.Id, resumeInput, default);
        Assert.Null(resumed.PausedAt);
        Assert.Equal(30, resumed.PausedSeconds);

        var outOfOrder = new WorkoutTimingInput(resumed.Revision, Guid.NewGuid(), new DateTimeOffset(pausedAt.AddSeconds(10), TimeSpan.Zero));
        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Pause(session.Id, outOfOrder, default));
        Assert.Equal(409, failure.Status);
    }

    [Fact] public async Task Finish_uses_the_client_time_and_closes_an_open_pause_once()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        var startedAt = DateTime.UtcNow.AddHours(-2);
        var row = await h.Db.Workouts.SingleAsync(workout => workout.Id == session.Id);
        row.StartedAt = startedAt;
        await h.Db.SaveChangesAsync();
        var current = await h.Workouts.Get(session.Id, default);
        await Complete(h, current, 60, 10, 8);
        current = await h.Workouts.Get(session.Id, default);

        var pausedAt = DateTime.UtcNow.AddMinutes(-30);
        var paused = await h.Workouts.Pause(session.Id,
            new WorkoutTimingInput(current.Revision, Guid.NewGuid(), new DateTimeOffset(pausedAt, TimeSpan.Zero)), default);
        var finishedAt = pausedAt.AddMinutes(20);
        var finishId = Guid.NewGuid();
        var finished = await h.Workouts.Finish(session.Id, paused.Revision, default, false, finishId,
            new DateTimeOffset(finishedAt, TimeSpan.Zero));

        Assert.Equal(finishedAt, finished.FinishedAt);
        Assert.Null(finished.PausedAt);
        Assert.Equal(20 * 60, finished.PausedSeconds);

        var replay = await h.Workouts.Finish(session.Id, paused.Revision, default, false, finishId,
            new DateTimeOffset(finishedAt, TimeSpan.Zero));
        Assert.Equal(finished.Revision, replay.Revision);
        Assert.Equal(finishedAt, replay.FinishedAt);
        Assert.Equal(20 * 60, replay.PausedSeconds);
    }

    [Fact] public async Task The_next_workout_prefills_a_suggestion_without_completing_it()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var first = await h.Workouts.Start(templateId, null, default);
        await Complete(h, first, 60, 10, 8);
        await h.Workouts.Finish(first.Id, null, default);

        var second = await h.Workouts.Start(templateId, null, default);
        var sets = second.Exercises.Single().Sets;
        // The plan asked for 8-10 at RPE 8 and got all ten of them, so the load moves and the
        // reps go back to the bottom of the range. Nothing is marked as done or rated for the user.
        Assert.Equal(62.5, sets[0].WeightKg);
        Assert.Equal(8, sets[0].Reps);
        Assert.False(sets[0].Done);
        // The program's reserve is filled in from history; the set is not rated as done.
        Assert.Equal(8, sets[0].Rpe);
    }

    [Fact] public async Task Finishing_keeps_only_the_sets_that_were_actually_completed()
    {
        var (h, templateId, benchId) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(benchId, "Bench press", null, [Harness.Set(8, 10), Harness.Set(8, 10)],
                [new SetInput(60, 10, 8, true), new SetInput(60, null, null, false)])], session.Revision, null), default);
        var finished = await h.Workouts.Finish(session.Id, null, default);
        var kept = Assert.Single(finished.Exercises).Sets;
        Assert.Single(kept);
        Assert.True(kept[0].Done);
        Assert.Equal(1, finished.CompletedSets);
        Assert.NotNull(finished.FinishedAt);
        Assert.False(finished.Active);
    }

    [Fact] public async Task A_partly_logged_workout_saves_only_what_was_logged_and_drops_exercises_left_untouched()
    {
        var h = await Harness.Create();
        await using var _h = h;
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null));
        await h.Seed(new SeedExercise("row", "Row", "Back", "Barbell", null));
        var benchId = await h.ExerciseId("bench");
        var rowId = await h.ExerciseId("row");
        var template = await h.Templates.Create(Harness.Template("Upper",
            Harness.Exercise(benchId, "Bench press", Harness.Set(8, 10), Harness.Set(8, 10), Harness.Set(8, 10)),
            Harness.Exercise(rowId, "Row", Harness.Set(8, 10), Harness.Set(8, 10))), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        await h.Workouts.Save(session.Id, new SessionInput(null,
        [
            new SessionExerciseInput(benchId, "Bench press", null, [Harness.Set(8, 10), Harness.Set(8, 10), Harness.Set(8, 10)],
                [new SetInput(60, 10, 8, true), new SetInput(60, 9, 8, true), new SetInput(60, null, null, false)]),
            new SessionExerciseInput(rowId, "Row", null, [Harness.Set(8, 10), Harness.Set(8, 10)],
                [new SetInput(40, null, null, false), new SetInput(40, null, null, false)])
        ], session.Revision, null), default);

        var finished = await h.Workouts.Finish(session.Id, null, default);

        var only = Assert.Single(finished.Exercises);
        Assert.Equal("Bench press", only.Name);
        Assert.Equal(2, only.Sets.Count);
        Assert.All(only.Sets, set => Assert.True(set.Done));
        Assert.Equal(2, finished.CompletedSets);
        var recorded = Assert.Single((await h.Workouts.History(0, 10, default)).Sessions);
        Assert.Equal(2, recorded.CompletedSets);
        Assert.Equal(1140, finished.VolumeKg);
    }

    [Fact] public async Task A_workout_of_logged_warmups_alone_cannot_be_saved()
    {
        var h = await Harness.Create();
        await using var _h = h;
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null));
        var benchId = await h.ExerciseId("bench");
        var template = await h.Templates.Create(Harness.Template("Warm-up only", Harness.Exercise(benchId, "Bench press",
            new SetPrescription(10, 10, null, 60, null, null, null, "10", "1 min", null, true, "inferred", "inferred", "extracted"),
            Harness.Set(8, 10))), null, 1, 0, default);
        var session = await h.Workouts.Start(template.Id, null, default);
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(benchId, "Bench press", null, session.Exercises.Single().Prescription,
                [new SetInput(20, 10, 7, true, true), new SetInput(null, null, null, false, false)])], session.Revision, null), default);

        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Finish(session.Id, null, default));
        Assert.Contains("working set", failure.Message);
        Assert.True((await h.Workouts.Get(session.Id, default)).Active);
    }

    [Fact] public async Task A_workout_with_no_completed_set_cannot_be_saved()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Finish(session.Id, null, default));
    }

    [Fact] public async Task Volume_counts_known_loads_only_and_never_reads_unknown_as_zero()
    {
        var (h, templateId, benchId) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(benchId, "Bench press", null, [Harness.Set(8, 10), Harness.Set(8, 10)],
                [new SetInput(60, 10, 8, true), new SetInput(null, 10, 8, true)])], session.Revision, null), default);
        var finished = await h.Workouts.Finish(session.Id, null, default);
        Assert.Equal(2, finished.CompletedSets);
        // 60 x 10 only. The unknown-load set is excluded rather than counted as zero.
        Assert.Equal(600, finished.VolumeKg);
    }

    [Fact] public async Task An_amrap_set_with_no_printed_count_starts_with_no_reps_filled_in()
    {
        var h = await Harness.Create();
        await using var _h = h;
        await h.SignIn();
        await h.Seed(new SeedExercise("ohp", "Barbell overhead press", "Shoulders", "Barbell", null));
        var pressId = await h.ExerciseId("ohp");
        // The stored bounds are the import's 1-rep placeholder for a row that reads "AMRAP".
        var template = await h.Templates.Create(Harness.Template("AMRAP test", Harness.Exercise(pressId, "Barbell overhead press",
            new SetPrescription(1, 1, 10, 180, null, "90% 1RM", "To failure / AMRAP", "AMRAP", "3.0", "0"),
            Harness.Set(8, 10))), null, 1, 0, default);

        var sets = (await h.Workouts.Start(template.Id, null, default)).Exercises.Single().Sets;

        Assert.Null(sets[0].Reps);
        Assert.Contains("as many reps as possible", sets[0].Suggestion!.Reason, StringComparison.OrdinalIgnoreCase);
        Assert.NotNull(sets[1].Reps);
    }

    [Fact] public async Task Warmup_rows_are_snapshotted_and_excluded_from_working_volume()
    {
        var h = await Harness.Create();
        await using var _h = h;
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null));
        var benchId = await h.ExerciseId("bench");
        var template = await h.Templates.Create(Harness.Template("Warm-up test", Harness.Exercise(benchId, "Bench press",
            new SetPrescription(10, 10, null, 60, null, null, null, "10", "1 min", null, true, "inferred", "inferred", "extracted"),
            Harness.Set(8, 10))), null, 1, 0, default);

        var session = await h.Workouts.Start(template.Id, null, default);
        Assert.True(session.Exercises.Single().Sets[0].Warmup);
        Assert.False(session.Exercises.Single().Sets[1].Warmup);
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(benchId, "Bench press", null, session.Exercises.Single().Prescription,
                [new SetInput(20, 10, 7, true, true), new SetInput(60, 10, 8, true, false)])], session.Revision, null), default);
        var finished = await h.Workouts.Finish(session.Id, null, default);
        Assert.Equal(600, finished.VolumeKg);
        Assert.Equal(1, finished.CompletedSets);
        Assert.Equal(1, finished.WarmupSets);
    }

    [Fact] public async Task A_bodyweight_set_at_zero_is_kept_as_a_real_zero()
    {
        var (h, templateId, benchId) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(benchId, "Bench press", null, [Harness.Set(8, 10)], [new SetInput(0, 12, 8, true)])], session.Revision, null), default);
        var finished = await h.Workouts.Finish(session.Id, null, default);
        Assert.Equal(0, finished.Exercises.Single().Sets.Single().WeightKg);
        Assert.Equal(0, finished.VolumeKg);
    }

    [Fact] public async Task A_stale_revision_is_refused_instead_of_overwriting_newer_work()
    {
        var (h, templateId, benchId) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        SessionInput Input(int? revision) => new(null,
            [new SessionExerciseInput(benchId, "Bench press", null, [Harness.Set(8, 10)], [new SetInput(60, 10, 8, true)])], revision, null);
        await h.Workouts.Save(session.Id, Input(session.Revision), default);
        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Save(session.Id, Input(session.Revision), default));
        Assert.Equal(409, failure.Status);
        Assert.Contains("another device", failure.Message);
    }

    [Fact] public async Task A_replayed_idempotency_id_cannot_write_the_same_change_twice()
    {
        var (h, templateId, benchId) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        var replay = Guid.NewGuid();
        SessionInput Input(int revision) => new(null,
            [new SessionExerciseInput(benchId, "Bench press", null, [Harness.Set(8, 10)], [new SetInput(60, 10, 8, true)])], revision, replay);
        var saved = await h.Workouts.Save(session.Id, Input(session.Revision), default);
        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Save(session.Id, Input(saved.Revision), default));
        Assert.Equal(409, failure.Status);
    }

    [Fact] public async Task History_keeps_the_name_the_exercise_had_when_it_was_performed()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        await Complete(h, session, 60, 10, 8);
        await h.Workouts.Finish(session.Id, null, default);

        // The catalog is renamed afterwards; the finished session must not follow it.
        await h.Seed(new SeedExercise("bench", "Renamed bench press", "Chest", "Barbell", null));
        var history = await h.Workouts.History(0, 10, default);
        Assert.Equal("Bench press", history.Sessions.Single().Exercises.Single().Name);
    }

    [Fact] public async Task Discarding_an_active_workout_removes_it_entirely()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        await h.Workouts.Discard(session.Id, default);
        Assert.Null(await h.Workouts.Active(default));
        Assert.Equal(0, await h.Db.Sets.CountAsync());
        Assert.Equal(0, await h.Db.SessionExercises.CountAsync());
    }

    [Fact] public async Task A_saved_workout_is_deleted_from_history_rather_than_discarded()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        await Complete(h, session, 60, 10, 8);
        await h.Workouts.Finish(session.Id, null, default);
        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Discard(session.Id, default));
        Assert.Equal(409, failure.Status);
        await h.Workouts.DeleteFromHistory(session.Id, default);
        Assert.Equal(0, (await h.Workouts.History(0, 10, default)).Total);
    }

    [Fact] public async Task History_marks_pr_when_estimated_1rm_increases_over_previous_sessions()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;

        // Session 1: 60 kg x 5 @ RPE 8 -> e1RM = 60 * (1 + 7/30) = 74 kg (baseline, not a PR increase)
        var s1 = await h.Workouts.Start(templateId, null, default);
        await Complete(h, s1, 60, 5, 8);
        await h.Workouts.Finish(s1.Id, null, default);

        var history1 = await h.Workouts.History(0, 10, default);
        var hSession1 = history1.Sessions.Single(s => s.Id == s1.Id);
        Assert.Equal(0, hSession1.PrCount);
        Assert.False(hSession1.Exercises.Single().IsPr);

        // Session 2: 65 kg x 5 @ RPE 8 -> e1RM = 65 * (1 + 7/30) = 80.17 kg > 74 kg -> PR!
        var s2 = await h.Workouts.Start(templateId, null, default);
        await Complete(h, s2, 65, 5, 8);
        await h.Workouts.Finish(s2.Id, null, default);

        var history2 = await h.Workouts.History(0, 10, default);
        var hSession2 = history2.Sessions.Single(s => s.Id == s2.Id);
        Assert.Equal(1, hSession2.PrCount);
        var hEx2 = hSession2.Exercises.Single();
        Assert.True(hEx2.IsPr);
        Assert.NotNull(hEx2.PrE1rmKg);
        Assert.Contains(hEx2.Sets, s => s.IsPr);

        // Session 3: 60 kg x 3 @ RPE 7 -> lower than previous best of 80.17 kg -> no PR
        var s3 = await h.Workouts.Start(templateId, null, default);
        await Complete(h, s3, 60, 3, 7);
        await h.Workouts.Finish(s3.Id, null, default);

        var history3 = await h.Workouts.History(0, 10, default);
        var hSession3 = history3.Sessions.Single(s => s.Id == s3.Id);
        Assert.Equal(0, hSession3.PrCount);
        Assert.False(hSession3.Exercises.Single().IsPr);
    }

    [Fact] public async Task An_active_workout_carries_each_movements_previous_best_for_live_pr_feedback()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;

        // With no finished history there is no bar to clear, so nothing can be called a PR yet.
        var first = await h.Workouts.Start(templateId, null, default);
        Assert.Null(first.Exercises.Single().PreviousBestE1rmKg);
        await Complete(h, first, 60, 5, 8);
        await h.Workouts.Finish(first.Id, null, default);

        // 60 kg x 5 @ RPE 8 -> 60 * (1 + 7/30) = 74 kg, the estimate the saved PR rule compares with.
        var second = await h.Workouts.Start(templateId, null, default);
        Assert.Equal(74, second.Exercises.Single().PreviousBestE1rmKg!.Value, 3);
        Assert.Equal(74, (await h.Workouts.Active(default))!.Exercises.Single().PreviousBestE1rmKg!.Value, 3);

        // Finished sessions report their own PRs instead; the live bar is only for the active one.
        await Complete(h, second, 65, 5, 8);
        await h.Workouts.Finish(second.Id, null, default);
        var history = await h.Workouts.History(0, 10, default);
        Assert.All(history.Sessions, session => Assert.Null(session.Exercises.Single().PreviousBestE1rmKg));
    }

    [Fact] public async Task History_marks_separate_rep_prs_for_high_reps_and_different_loads()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;

        // Session 1: 60 kg x 10 @ RPE 8 -> first exposure establishes baseline of 10 reps at 60 kg (no PR)
        var s1 = await h.Workouts.Start(templateId, null, default);
        await Complete(h, s1, 60, 10, 8);
        await h.Workouts.Finish(s1.Id, null, default);

        var history1 = await h.Workouts.History(0, 10, default);
        var hSession1 = history1.Sessions.Single(s => s.Id == s1.Id);
        Assert.Equal(0, hSession1.PrCount);
        Assert.False(hSession1.Exercises.Single().IsPr);

        // Session 2: 60 kg x 12 @ RPE 8 -> effective reps = 14 > 12, e1RM is null, but 12 > 10 reps at 60 kg -> Rep PR!
        var s2 = await h.Workouts.Start(templateId, null, default);
        await Complete(h, s2, 60, 12, 8);
        await h.Workouts.Finish(s2.Id, null, default);

        var history2 = await h.Workouts.History(0, 10, default);
        var hSession2 = history2.Sessions.Single(s => s.Id == s2.Id);
        Assert.Equal(1, hSession2.PrCount);
        var hEx2 = hSession2.Exercises.Single();
        Assert.True(hEx2.IsPr);
        Assert.Equal("reps", hEx2.PrKind);
        Assert.Equal(12, hEx2.PrReps);
        Assert.Contains(hEx2.Sets, s => s.IsPr && s.PrKind == "reps");

        // Session 3: 40 kg x 20 reps (15-30 rep range) -> first exposure at 40 kg establishes baseline (no PR)
        var s3 = await h.Workouts.Start(templateId, null, default);
        await Complete(h, s3, 40, 20, 8);
        await h.Workouts.Finish(s3.Id, null, default);

        var history3 = await h.Workouts.History(0, 10, default);
        var hSession3 = history3.Sessions.Single(s => s.Id == s3.Id);
        Assert.Equal(0, hSession3.PrCount);

        // Session 4: 40 kg x 25 reps -> 25 > 20 reps -> Rep PR!
        var s4 = await h.Workouts.Start(templateId, null, default);
        await Complete(h, s4, 40, 25, 8);
        await h.Workouts.Finish(s4.Id, null, default);

        var history4 = await h.Workouts.History(0, 10, default);
        var hSession4 = history4.Sessions.Single(s => s.Id == s4.Id);
        Assert.Equal(1, hSession4.PrCount);
        var hEx4 = hSession4.Exercises.Single();
        Assert.True(hEx4.IsPr);
        Assert.Equal("reps", hEx4.PrKind);
        Assert.Equal(25, hEx4.PrReps);

        // Session 5: 60 kg x 12 reps -> ties previous best of 12 at 60 kg -> ties do not win, no PR
        var s5 = await h.Workouts.Start(templateId, null, default);
        await Complete(h, s5, 60, 12, 8);
        await h.Workouts.Finish(s5.Id, null, default);

        var history5 = await h.Workouts.History(0, 10, default);
        var hSession5 = history5.Sessions.Single(s => s.Id == s5.Id);
        Assert.Equal(0, hSession5.PrCount);
        Assert.False(hSession5.Exercises.Single().IsPr);
    }

    [Fact] public async Task Rep_pr_rules_warmups_unknown_load_and_account_isolation()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;

        // Baseline: 50 kg x 8 reps
        var s1 = await h.Workouts.Start(templateId, null, default);
        await Complete(h, s1, 50, 8, 8);
        await h.Workouts.Finish(s1.Id, null, default);

        // Active workout carries PreviousRepRecords
        var active = await h.Workouts.Start(templateId, null, default);
        var activeEx = active.Exercises.Single();
        var structuredBaseline = Assert.Single(activeEx.PreviousRepRecords!);
        Assert.Equal(LoadModels.External, structuredBaseline.LoadModel);
        Assert.Equal(ResistanceModes.External, structuredBaseline.ResistanceMode);
        Assert.Equal(50, structuredBaseline.LoadKg);
        Assert.Equal(8, structuredBaseline.Reps);
        await h.Workouts.Discard(active.Id, default);

        // Warmup: warm-up set doing 15 reps at 50 kg does not earn PR
        var s2 = await h.Workouts.Start(templateId, null, default);
        // A workout needs a working set to be saved, so a lighter one rides along; it beats nothing.
        var s2Exercise = s2.Exercises.Single();
        await h.Workouts.Save(s2.Id, new SessionInput(null,
            [new SessionExerciseInput(s2Exercise.ExerciseId, s2Exercise.Name, null, s2Exercise.Prescription,
                [new SetInput(50, 15, 8, true, true), new SetInput(50, 3, 8, true, false)])], s2.Revision, null), default);
        await h.Workouts.Finish(s2.Id, null, default);

        var history2 = await h.Workouts.History(0, 10, default);
        var hSession2 = history2.Sessions.Single(s => s.Id == s2.Id);
        Assert.Equal(0, hSession2.PrCount);

        // Unknown load: null weight on external exercise does not earn PR
        var s3 = await h.Workouts.Start(templateId, null, default);
        await Complete(h, s3, null, 20, 8);
        await h.Workouts.Finish(s3.Id, null, default);

        var history3 = await h.Workouts.History(0, 10, default);
        var hSession3 = history3.Sessions.Single(s => s.Id == s3.Id);
        Assert.Equal(0, hSession3.PrCount);
    }

    [Fact] public async Task A_set_can_earn_both_strength_and_rep_bests_but_counts_once()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;

        var baseline = await h.Workouts.Start(templateId, null, default);
        await Complete(h, baseline, 65, 8, 8);
        await h.Workouts.Finish(baseline.Id, null, default);

        var improved = await h.Workouts.Start(templateId, null, default);
        await Complete(h, improved, 65, 10, 8);
        await h.Workouts.Finish(improved.Id, null, default);

        var history = await h.Workouts.History(0, 10, default);
        var current = history.Sessions.Single(session => session.Id == improved.Id);
        var exercise = Assert.Single(current.Exercises);
        Assert.Equal(1, current.PrCount);
        Assert.True(exercise.IsPr);
        Assert.Equal("both", exercise.PrKind);
        Assert.Equal(10, exercise.PrReps);
        Assert.Contains(exercise.Sets, set => set.IsPr && set.PrKind == "both");
    }

    [Fact] public async Task Rep_best_baselines_are_scoped_to_the_active_account()
    {
        var (h, templateId, benchId) = await Ready();
        await using var _h = h;

        var aliceWorkout = await h.Workouts.Start(templateId, null, default);
        await Complete(h, aliceWorkout, 50, 8, 8);
        await h.Workouts.Finish(aliceWorkout.Id, null, default);

        var bob = await h.CreateUser("bob");
        h.Db.CurrentUser = bob.Id;
        var bobTemplate = await h.Templates.Create(
            Harness.Template("Bob's Push", Harness.Exercise(benchId, "Bench press", Harness.Set(8, 10))), null, 1, 0, default);
        var bobWorkout = await h.Workouts.Start(bobTemplate.Id, null, default);

        Assert.Empty(Assert.Single(bobWorkout.Exercises).PreviousRepRecords ?? []);
        await Complete(h, bobWorkout, 50, 10, 8);
        await h.Workouts.Finish(bobWorkout.Id, null, default);

        var bobHistory = await h.Workouts.History(0, 10, default);
        var bobCompleted = Assert.Single(bobHistory.Sessions);
        Assert.Equal(0, bobCompleted.PrCount);
        Assert.False(Assert.Single(bobCompleted.Exercises).IsPr);
    }

    private static async Task Complete(Harness h, SessionView session, double? weight, int reps, double? rpe, bool warmup = false)
    {
        var exercise = session.Exercises.Single();
        await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(exercise.ExerciseId, exercise.Name, null, exercise.Prescription,
                exercise.Sets.Select(_ => new SetInput(weight, reps, rpe, true, warmup)).ToList())], session.Revision, null), default);
    }

    [Fact] public async Task Activity_totals_count_logged_working_sets_including_timed_work_and_exclude_pauses()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var active = Assert.Single(await h.Workouts.Activity(today, today, "UTC", default));
        Assert.Null(active.WorkingSets);
        Assert.Null(active.TrainingMinutes);
        await Complete(h, session, 60, 10, 8);
        await h.Workouts.Finish(session.Id, null, default);
        var entity = await h.Db.Workouts.SingleAsync(w => w.Id == session.Id);
        // Midday, so the hour it lasted stays on one date whenever the test runs.
        var trained = today.AddDays(-1);
        entity.StartedAt = trained.ToDateTime(new TimeOnly(12, 0), DateTimeKind.Utc);
        entity.FinishedAt = entity.StartedAt.AddHours(1);
        entity.PausedSeconds = 600;
        entity.PausedAt = entity.FinishedAt.Value.AddMinutes(-10);
        var sets = await h.Db.Sets.OrderBy(s => s.Position).ToListAsync();
        sets[0].Warmup = true;
        sets[1].DurationSeconds = 45;
        await h.Db.SaveChangesAsync();
        var finished = Assert.Single(await h.Workouts.Activity(trained, trained, "UTC", default));
        Assert.Equal(1, finished.WorkingSets);
        Assert.Equal(40, finished.TrainingMinutes);
        sets[1].Done = false;
        await h.Db.SaveChangesAsync();
        Assert.Equal(0, Assert.Single(await h.Workouts.Activity(trained, trained, "UTC", default)).WorkingSets);
    }

    [Fact] public async Task Activity_dates_a_workout_that_runs_past_midnight_by_the_day_it_started()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, "Late push", default);
        await Complete(h, session, 60, 10, 8);
        await h.Workouts.Finish(session.Id, null, default);
        // Sunday 23:30 to Monday 00:40: history and session detail say Sunday, so the calendar must too.
        var entity = await h.Db.Workouts.SingleAsync(w => w.Id == session.Id);
        entity.StartedAt = new DateTime(2026, 11, 29, 23, 30, 0, DateTimeKind.Utc);
        entity.FinishedAt = new DateTime(2026, 11, 30, 0, 40, 0, DateTimeKind.Utc);
        entity.PausedSeconds = 0;
        entity.PausedAt = null;
        await h.Db.SaveChangesAsync();

        var sunday = Assert.Single(await h.Workouts.Activity(new DateOnly(2026, 11, 29), new DateOnly(2026, 11, 29), "UTC", default));
        Assert.Equal(new DateOnly(2026, 11, 29), sunday.Date);
        Assert.Equal(70, sunday.TrainingMinutes);
        Assert.Empty(await h.Workouts.Activity(new DateOnly(2026, 11, 30), new DateOnly(2026, 12, 6), "UTC", default));
    }

    [Fact] public async Task Activity_range_starts_at_the_earliest_workout_in_the_callers_time_zone()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        Assert.Null((await h.Workouts.ActivityRange("UTC", default)).First);
        var session = await h.Workouts.Start(templateId, "Old push", default);
        await Complete(h, session, 60, 10, 8);
        await h.Workouts.Finish(session.Id, null, default);
        var entity = await h.Db.Workouts.SingleAsync(w => w.Id == session.Id);
        // 22:00 UTC on New Year's Eve is already New Year's Day in Kuala Lumpur.
        entity.StartedAt = new DateTime(2024, 12, 31, 22, 0, 0, DateTimeKind.Utc);
        entity.FinishedAt = entity.StartedAt.AddHours(1);
        await h.Db.SaveChangesAsync();
        Assert.Equal(new DateOnly(2024, 12, 31), (await h.Workouts.ActivityRange("UTC", default)).First);
        Assert.Equal(new DateOnly(2025, 1, 1), (await h.Workouts.ActivityRange("Asia/Kuala_Lumpur", default)).First);
        await Assert.ThrowsAsync<DomainException>(() => h.Workouts.ActivityRange("Not/AZone", default));
    }

    [Fact] public async Task Activity_marks_completed_and_active_sessions_on_their_start_date()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        var active = await h.Workouts.Start(templateId, "Morning push", default);

        var activity = await h.Workouts.Activity(today.AddDays(-7), today.AddDays(7), "UTC", default);
        var activeItem = Assert.Single(activity);
        Assert.Equal(active.Id, activeItem.Id);
        Assert.Equal("Push", activeItem.Name);
        Assert.Equal("in_progress", activeItem.Status);
        Assert.Equal(DateOnly.FromDateTime(active.StartedAt), activeItem.Date);

        await Complete(h, active, 60, 10, 8);
        var finished = await h.Workouts.Finish(active.Id, null, default);

        activity = await h.Workouts.Activity(today.AddDays(-7), today.AddDays(7), "UTC", default);
        var finishedItem = Assert.Single(activity);
        Assert.Equal(finished.Id, finishedItem.Id);
        Assert.Equal("Push", finishedItem.Name);
        Assert.Equal("completed", finishedItem.Status);
        Assert.Equal(DateOnly.FromDateTime(finished.StartedAt), finishedItem.Date);
    }

    [Fact] public async Task Activity_filters_by_date_range_and_preserves_tenant_isolation()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        var s1 = await h.Workouts.Start(templateId, "Push 1", default);
        await Complete(h, s1, 60, 10, 8);
        await h.Workouts.Finish(s1.Id, null, default);

        var pastActivity = await h.Workouts.Activity(today.AddDays(-10), today.AddDays(-1), "UTC", default);
        Assert.Empty(pastActivity);

        var todayActivity = await h.Workouts.Activity(today, today, "UTC", default);
        Assert.Single(todayActivity);

        var h2 = await Harness.Create();
        await h2.SignIn("other-user");
        var h2Activity = await h2.Workouts.Activity(today.AddDays(-1), today.AddDays(1), "UTC", default);
        Assert.Empty(h2Activity);
    }

    [Fact] public async Task Activity_localizes_timestamps_with_positive_and_negative_utc_offsets()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;

        var s = await h.Workouts.Start(templateId, "Night push", default);
        await Complete(h, s, 60, 10, 8);
        var finished = await h.Workouts.Finish(s.Id, null, default);

        // Started at 23:30 UTC on 2026-06-15; the workout is dated by its start.
        var entity = await h.Db.Workouts.SingleAsync(w => w.Id == finished.Id);
        entity.StartedAt = new DateTime(2026, 6, 15, 23, 30, 0, DateTimeKind.Utc);
        entity.FinishedAt = new DateTime(2026, 6, 15, 23, 50, 0, DateTimeKind.Utc);
        entity.PausedAt = null;
        await h.Db.SaveChangesAsync();

        // In Asia/Tokyo (UTC+9), 23:30 UTC on June 15 is 08:30 on June 16
        var tokyoJune16 = await h.Workouts.Activity(new DateOnly(2026, 6, 16), new DateOnly(2026, 6, 16), "Asia/Tokyo", default);
        var tokyoItem = Assert.Single(tokyoJune16);
        Assert.Equal(new DateOnly(2026, 6, 16), tokyoItem.Date);

        var tokyoJune15 = await h.Workouts.Activity(new DateOnly(2026, 6, 15), new DateOnly(2026, 6, 15), "Asia/Tokyo", default);
        Assert.Empty(tokyoJune15);

        // In America/New_York (UTC-4 in summer), 23:30 UTC on June 15 is 19:30 on June 15
        var nyJune15 = await h.Workouts.Activity(new DateOnly(2026, 6, 15), new DateOnly(2026, 6, 15), "America/New_York", default);
        var nyItem = Assert.Single(nyJune15);
        Assert.Equal(new DateOnly(2026, 6, 15), nyItem.Date);

        var nyJune16 = await h.Workouts.Activity(new DateOnly(2026, 6, 16), new DateOnly(2026, 6, 16), "America/New_York", default);
        Assert.Empty(nyJune16);
    }

    [Fact] public async Task Activity_localizes_active_session_started_at_across_midnight()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;

        var active = await h.Workouts.Start(templateId, "Midnight push", default);
        var entity = await h.Db.Workouts.SingleAsync(w => w.Id == active.Id);
        entity.StartedAt = new DateTime(2026, 6, 15, 23, 30, 0, DateTimeKind.Utc);
        await h.Db.SaveChangesAsync();

        // Tokyo: June 16
        var tokyo = await h.Workouts.Activity(new DateOnly(2026, 6, 16), new DateOnly(2026, 6, 16), "Asia/Tokyo", default);
        Assert.Equal(new DateOnly(2026, 6, 16), Assert.Single(tokyo).Date);
        Assert.Equal("in_progress", tokyo[0].Status);

        // New York: June 15
        var ny = await h.Workouts.Activity(new DateOnly(2026, 6, 15), new DateOnly(2026, 6, 15), "America/New_York", default);
        Assert.Equal(new DateOnly(2026, 6, 15), Assert.Single(ny).Date);
        Assert.Equal("in_progress", ny[0].Status);
    }

    [Fact] public async Task Activity_handles_daylight_saving_transition_boundaries()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;

        // In US Eastern time, DST starts second Sunday in March (March 8, 2026).
        // Before transition (EST = UTC-5): March 7, 2026 at 04:30 UTC -> March 6 at 23:30 EST
        var s1 = await h.Workouts.Start(templateId, "Pre-DST", default);
        await Complete(h, s1, 60, 10, 8);
        await h.Workouts.Finish(s1.Id, null, default);
        var e1 = await h.Db.Workouts.SingleAsync(w => w.Id == s1.Id);
        e1.StartedAt = new DateTime(2026, 3, 7, 4, 30, 0, DateTimeKind.Utc);
        e1.FinishedAt = new DateTime(2026, 3, 7, 5, 30, 0, DateTimeKind.Utc);
        e1.PausedAt = null;

        // After transition (EDT = UTC-4): March 9, 2026 at 03:30 UTC -> March 8 at 23:30 EDT
        // Start another session for user
        var s2 = new WorkoutSession
        {
            UserId = e1.UserId,
            Name = "Post-DST",
            StartedAt = new DateTime(2026, 3, 9, 2, 0, 0, DateTimeKind.Utc),
            FinishedAt = new DateTime(2026, 3, 9, 3, 30, 0, DateTimeKind.Utc)
        };
        h.Db.Workouts.Add(s2);
        await h.Db.SaveChangesAsync();

        var estItems = await h.Workouts.Activity(new DateOnly(2026, 3, 6), new DateOnly(2026, 3, 6), "America/New_York", default);
        Assert.Equal(new DateOnly(2026, 3, 6), Assert.Single(estItems).Date);

        var edtItems = await h.Workouts.Activity(new DateOnly(2026, 3, 8), new DateOnly(2026, 3, 8), "America/New_York", default);
        Assert.Equal(new DateOnly(2026, 3, 8), Assert.Single(edtItems).Date);
    }

    [Fact] public async Task Activity_rejects_missing_or_invalid_time_zones()
    {
        var (h, _, _) = await Ready();
        await using var _h = h;
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        var exMissing = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Activity(today, today, null, default));
        Assert.Equal(400, exMissing.Status);

        var exEmpty = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Activity(today, today, "   ", default));
        Assert.Equal(400, exEmpty.Status);

        var exInvalid = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Activity(today, today, "Moon/Mare_Tranquillitatis", default));
        Assert.Equal(400, exInvalid.Status);
    }

    [Fact] public async Task Active_workout_duration_can_be_shortened_and_replayed_idempotently()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        var entity = await h.Db.Workouts.SingleAsync(w => w.Id == session.Id);
        var startedAt = DateTime.UtcNow.AddHours(-3);
        entity.StartedAt = startedAt;
        await h.Db.SaveChangesAsync();

        var occurredAt = startedAt.AddHours(3);
        var mutationId = Guid.NewGuid();
        var targetSeconds = 105 * 60; // 1 hour 45 minutes
        var adjusted = await h.Workouts.AdjustDuration(
            session.Id,
            new WorkoutDurationInput(session.Revision, mutationId, targetSeconds, occurredAt),
            default);

        Assert.Equal(startedAt, adjusted.StartedAt);
        Assert.Equal(75 * 60, adjusted.PausedSeconds);
        Assert.Equal(session.Revision + 1, adjusted.Revision);

        var replay = await h.Workouts.AdjustDuration(
            session.Id,
            new WorkoutDurationInput(session.Revision, mutationId, targetSeconds, occurredAt),
            default);
        Assert.Equal(adjusted.Revision, replay.Revision);
        Assert.Equal(75 * 60, replay.PausedSeconds);
    }

    [Fact] public async Task Active_workout_duration_can_be_lengthened_past_wall_time_and_adjusted_while_paused()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        var entity = await h.Db.Workouts.SingleAsync(w => w.Id == session.Id);
        var startedAt = DateTime.UtcNow.AddMinutes(-5);
        entity.StartedAt = startedAt;
        await h.Db.SaveChangesAsync();

        var lengthenAt = startedAt.AddMinutes(5);
        var lengthened = await h.Workouts.AdjustDuration(
            session.Id,
            new WorkoutDurationInput(session.Revision, Guid.NewGuid(), 20 * 60, lengthenAt),
            default);
        Assert.Equal(0, lengthened.PausedSeconds);
        Assert.Equal(lengthenAt.AddMinutes(-20), lengthened.StartedAt);

        var pauseAt = lengthenAt.AddSeconds(10);
        var paused = await h.Workouts.Pause(session.Id, new WorkoutTimingInput(lengthened.Revision, Guid.NewGuid(), pauseAt), default);
        var adjustedPaused = await h.Workouts.AdjustDuration(
            session.Id,
            new WorkoutDurationInput(paused.Revision, Guid.NewGuid(), 15 * 60, pauseAt.AddSeconds(5)),
            default);
        Assert.Equal(paused.PausedAt, adjustedPaused.PausedAt);
        Assert.Equal(5 * 60 + 10, adjustedPaused.PausedSeconds);
    }

    [Fact] public async Task Active_workout_duration_rejects_out_of_bounds_and_finish_handles_future_last_timing_event()
    {
        var (h, templateId, _) = await Ready();
        await using var _h = h;
        var session = await h.Workouts.Start(templateId, null, default);
        await Complete(h, session, 60, 10, 8);
        var current = await h.Workouts.Get(session.Id, default);

        var tooShort = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.AdjustDuration(
            session.Id,
            new WorkoutDurationInput(current.Revision, Guid.NewGuid(), 30, DateTime.UtcNow),
            default));
        Assert.Equal(400, tooShort.Status);

        var entity = await h.Db.Workouts.SingleAsync(w => w.Id == session.Id);
        entity.LastTimingEventAt = DateTime.UtcNow.AddMinutes(1);
        await h.Db.SaveChangesAsync();

        var finished = await h.Workouts.Finish(session.Id, current.Revision, default);
        Assert.False(finished.Active);
        Assert.True(finished.FinishedAt >= entity.LastTimingEventAt);
    }
}
