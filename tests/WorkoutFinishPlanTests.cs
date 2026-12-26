using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class WorkoutFinishPlanTests
{
    [Fact]
    public async Task Removing_a_warmup_names_it_in_the_review_and_saved_changes()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench", "Chest", "Barbell", null));
        var id = await h.ExerciseId("bench");
        var exercise = Harness.Exercise(id, "Bench", Harness.Set(5, 5) with { Warmup = true }, Harness.Set(5, 5) with { Warmup = true }, Harness.Set(8, 10));
        var program = await h.Programs.Create(new ProgramInput("Program", [
            new ProgramWorkoutInput(1, "First", "Push", null, [exercise with { RepeatRole = "main" }], RepeatGroup: "full"),
            new ProgramWorkoutInput(2, "Upper", "Push", null, [exercise], RepeatGroup: "upper"),
            new ProgramWorkoutInput(3, "Renamed", "Push", null, [exercise with { RepeatRole = "main" }], RepeatGroup: "full"),
            new ProgramWorkoutInput(4, "No warm-ups", "Push", null, [exercise with { RepeatRole = "main", Sets = [Harness.Set(8, 10), Harness.Set(8, 10), Harness.Set(8, 10)] }], RepeatGroup: "full")
        ]), true, null, default);
        var session = await h.Workouts.Start(program.Workouts.Single(day => day.Week == 1).Id, null, default);
        var active = session.Exercises.Single();
        session = await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(id, active.Name, "Brace", [active.Prescription[1], active.Prescription[2]],
                [new SetInput(null, null, null, false, Warmup: true, Id: active.Sets[1].Id), new SetInput(60, 8, 8, true, Id: active.Sets[2].Id)], Id: active.Id)], session.Revision, null), default);

        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var option = Assert.Single(preview.Options!, o => o.Key.Contains("/remove/"));
        Assert.Contains("Remove set 1 (warm-up", option.Label);
        var cue = Assert.Single(preview.Options!, o => o.Key.EndsWith("/note"));
        Assert.Contains("No warm-ups", Assert.Single(option.Targets, t => t.Skipped).Label);
        Assert.DoesNotContain(option.Targets, t => t.Label.Contains("Upper"));
        var repeat = Assert.Single(option.Targets, t => t.Repeat && !t.Skipped);
        Assert.Contains("Renamed", repeat.Label);
        var saved = await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate:
            new FinishPlanUpdateInput("selected", preview.ChangesHash, preview.ProgramRevision, preview.DayRevisions, new() { [option.Key] = [repeat.Id], [cue.Key] = cue.Targets.Select(t => t.Id).ToList() }));
        foreach (var day in program.Workouts)
        {
            var row = await h.Db.TemplateExercises.SingleAsync(r => r.TemplateId == day.Id);
            Assert.Equal(day.Week == 1 ? "" : "Brace", row.Note);
            Assert.Equal(day.Week == 3 ? 2 : 3, Json.Read<List<SetPrescription>>(row.SetsJson).Count);
        }
        Assert.Contains("Removed 1 warm-up set", saved.ProgramUpdates!.SelectMany(u => u.Changes));
    }

    [Fact]
    public async Task Finish_carries_only_changed_fields_and_replays_without_applying_twice()
    {
        await using var h = await Harness.Create();
        var edited = await Prepare(h);
        var preview = await h.Workouts.PreviewFinishPlan(edited.Id, default);
        Assert.Equal(1, preview.Counts.Program);
        Assert.Equal("Updated exercise notes", Assert.Single(Assert.Single(preview.Edits).Changes));
        var input = SelectAll(preview);
        var mutationId = Guid.NewGuid();
        var saved = await h.Workouts.Finish(edited.Id, edited.Revision, default, mutationId: mutationId, planUpdate: input);
        Assert.False(saved.Active);
        var update = Assert.Single(saved.ProgramUpdates!);
        Assert.Equal("Bench", update.Name);
        Assert.Equal(1, update.Occurrences);
        Assert.Equal("Updated exercise notes", Assert.Single(update.Changes));
        var days = await h.Db.Templates.Where(t => t.ProgramId == edited.ProgramId).ToListAsync();
        foreach (var day in days)
        {
            var row = await h.Db.TemplateExercises.SingleAsync(e => e.TemplateId == day.Id);
            // The workout's own day keeps its plan; only the selected later day takes the note.
            Assert.Equal(day.Week == 1 ? "Original" : "Workout note", row.Note);
            var sets = Json.Read<List<SetPrescription>>(row.SetsJson);
            Assert.Equal(day.Week == 1 ? 8 : 6, sets[0].RepMin);
            Assert.Equal(day.Week == 1 ? "2" : "3", sets[0].Rir);
        }
        var revisions = days.Select(d => d.Revision).ToList();
        var replayed = await h.Workouts.Finish(edited.Id, edited.Revision, default, mutationId: mutationId, planUpdate: input);
        Assert.Equal(saved.ProgramUpdates![0].Changes, Assert.Single(replayed.ProgramUpdates!).Changes);
        Assert.Equal(revisions, days.Select(d => d.Revision));
    }

    [Fact]
    public async Task A_concurrent_day_edit_refuses_finish_without_changing_any_program_day()
    {
        await using var h = await Harness.Create();
        var edited = await Prepare(h);
        var preview = await h.Workouts.PreviewFinishPlan(edited.Id, default);
        var other = await h.Db.Templates.SingleAsync(t => t.ProgramId == edited.ProgramId && t.Week == 2);
        other.Revision++;
        var otherExercise = await h.Db.TemplateExercises.SingleAsync(e => e.TemplateId == other.Id);
        otherExercise.Note = "Other device";
        await h.Db.SaveChangesAsync();
        var input = SelectAll(preview);
        var failure = await Assert.ThrowsAsync<DomainException>(() => h.Workouts.Finish(edited.Id, edited.Revision, default, planUpdate: input));
        Assert.Equal(409, failure.Status);
        Assert.True((await h.Workouts.Get(edited.Id, default)).Active);
        var home = await h.Db.TemplateExercises.SingleAsync(e => e.TemplateId == edited.TemplateId);
        Assert.Equal("Original", home.Note);
        Assert.Equal("Other device", otherExercise.Note);
    }

    [Fact]
    public async Task A_changed_set_type_preserves_the_other_days_rep_range_and_effort_taper()
    {
        await using var h = await Harness.Create();
        var edited = await Prepare(h);
        var exercise = edited.Exercises[0];
        var prescription = exercise.Prescription.Select(set => set with { Notes = "Myo-reps" }).ToList();
        edited = await h.Workouts.Save(edited.Id, new SessionInput(null,
            [new SessionExerciseInput(exercise.ExerciseId, exercise.Name, exercise.Note, prescription,
                exercise.Sets.Select(set => new SetInput(set.WeightKg, set.Reps, set.Rpe, set.Done, Id: set.Id, Rir: set.Rir)).ToList(), Id: exercise.Id)], edited.Revision, null), default);
        var preview = await h.Workouts.PreviewFinishPlan(edited.Id, default);
        await h.Workouts.Finish(edited.Id, edited.Revision, default, planUpdate:
            new FinishPlanUpdateInput("selected", preview.ChangesHash, preview.ProgramRevision, preview.DayRevisions,
                preview.Options!.ToDictionary(o => o.Key, o => o.Targets.Where(t => !t.Skipped).Select(t => t.Id).ToList())));
        var other = await h.Db.Templates.SingleAsync(t => t.ProgramId == edited.ProgramId && t.Week == 2);
        var row = await h.Db.TemplateExercises.SingleAsync(e => e.TemplateId == other.Id);
        var set = Json.Read<List<SetPrescription>>(row.SetsJson).Single();
        Assert.Equal("Myo-reps", set.Notes);
        Assert.Equal(6, set.RepMin);
        Assert.Equal(8, set.RepMax);
        Assert.Equal("3", set.Rir);
    }

    [Fact]
    public async Task Pair_review_maps_roles_after_reordering_and_keeps_the_source_unchanged()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench", "Chest", "Barbell", null));
        var id = await h.ExerciseId("bench");
        var first = Harness.Exercise(id, "Bench", Harness.Set(8, 10)) with { RepeatRole = "top" };
        var second = first with { RepeatRole = "backoff" };
        var program = await h.Programs.Create(new ProgramInput("Pairs", [
            new ProgramWorkoutInput(1, "First", null, null, [first, second], RepeatGroup: "full"),
            new ProgramWorkoutInput(2, "Later", null, null, [second, first], RepeatGroup: "full")
        ]), true, null, default);
        var session = await h.Workouts.Start(program.Workouts.Single(d => d.Week == 1).Id, null, default);
        session = await h.Workouts.Save(session.Id, new SessionInput(null,
            session.Exercises.Select((e, i) => new SessionExerciseInput(id, e.Name, e.Note, e.Prescription,
                [new SetInput(60, 8, 8, true, Id: e.Sets[0].Id)], SequenceGroup: $"A{i + 1}", Id: e.Id)).ToList(),
            session.Revision, null), default);
        var preview = await h.Workouts.PreviewFinishPlan(session.Id, default);
        var option = Assert.Single(preview.Options!, o => o.Key.StartsWith("pairs/"));
        var target = Assert.Single(option.Targets, t => t.Repeat && !t.Skipped);
        Assert.Contains("A2", target.Label);
        await h.Workouts.Finish(session.Id, session.Revision, default, planUpdate:
            new("selected", preview.ChangesHash, preview.ProgramRevision, preview.DayRevisions, new() { [option.Key] = [target.Id] }));
        var rows = await h.Db.TemplateExercises.Where(r => r.TemplateId == target.Id).OrderBy(r => r.Position).ToListAsync();
        Assert.Equal(["A1", "A2"], rows.Select(r => r.SequenceGroup));
        Assert.All(await h.Db.TemplateExercises.Where(r => r.TemplateId != target.Id).ToListAsync(), r => Assert.Empty(r.SequenceGroup));
    }

    internal static FinishPlanUpdateInput SelectAll(FinishPlanPreview preview) => new("selected", preview.ChangesHash, preview.ProgramRevision, preview.DayRevisions,
        preview.Options!.ToDictionary(o => o.Key, o => o.Targets.Where(t => !t.Skipped).Select(t => t.Id).ToList()));

    private static async Task<SessionView> Prepare(Harness h)
    {
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench", "Chest", "Barbell", null));
        var id = await h.ExerciseId("bench");
        var program = await h.Programs.Create(new ProgramInput("Program", [
            new ProgramWorkoutInput(1, "First", "Push", null,
                [Harness.Exercise(id, "Bench", Harness.Set(8, 10) with { Rir = "2" }) with { Note = "Original" }]),
            new ProgramWorkoutInput(2, "Second", "Push", null,
                [Harness.Exercise(id, "Bench", Harness.Set(6, 8) with { Rir = "3" }) with { Note = "Later" }])
        ]), true, null, default);
        var session = await h.Workouts.Start(program.Workouts.Single(d => d.Week == 1).Id, null, default);
        var exercise = session.Exercises[0];
        return await h.Workouts.Save(session.Id, new SessionInput(null,
            [new SessionExerciseInput(id, exercise.Name, "Workout note", exercise.Prescription,
                [new SetInput(60, 8, 8, true, Id: exercise.Sets[0].Id)], Id: exercise.Id)], session.Revision, null), default);
    }

    [Fact]
    public async Task Amrap_set_round_tripped_back_to_original_keeps_can_restore_false_and_offers_no_finish_change()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench", "Chest", "Barbell", null));
        var id = await h.ExerciseId("bench");
        var working = Harness.Set(8, 12) with { Rir = "2", RepsSource = "extracted", RpeSource = "extracted", RestSource = "extracted" };
        var amrap = new SetPrescription(1, 1, 10, 90, null, null, "Last set to failure",
            RepsSource: "extracted", RpeSource: "extracted", RestSource: "extracted", Rir: "0", RepsText: "AMRAP");
        var program = await h.Programs.Create(new ProgramInput("AmrapProgram", [
            new ProgramWorkoutInput(1, "First", "Push", null, [Harness.Exercise(id, "Bench", working, working, amrap)]),
            new ProgramWorkoutInput(2, "Second", "Push", null, [Harness.Exercise(id, "Bench", working, working, amrap)])
        ]), true, null, default);
        var session = await h.Workouts.Start(program.Workouts.Single(d => d.Week == 1).Id, null, default);
        var ex = session.Exercises.Single();

        // Save the restored AMRAP prescription with exact original fields after switching away and back.
        var restoredPrescription = ex.Prescription.Select((p, i) => i == 2
            ? p with { RepMin = 1, RepMax = 1, RepsText = "AMRAP", TargetRpe = 10, Rir = "0", Notes = "Last set to failure", RepsSource = "extracted", RpeSource = "extracted" }
            : p).ToList();
        var saved = await h.Workouts.Save(session.Id, new SessionInput(null, [
            new SessionExerciseInput(ex.ExerciseId, ex.Name, ex.Note, restoredPrescription, [
                new SetInput(60, 10, 8, true, Id: ex.Sets[0].Id, Rir: "2"),
                new SetInput(60, 10, 8, true, Id: ex.Sets[1].Id, Rir: "2"),
                new SetInput(60, 12, 10, true, Id: ex.Sets[2].Id, Rir: "0")
            ], Id: ex.Id)
        ], session.Revision, null), default);

        Assert.False(saved.Exercises.Single().CanRestore);
        var preview = await h.Workouts.PreviewFinishPlan(saved.Id, default);
        Assert.Empty(preview.Options ?? []);
    }
}
