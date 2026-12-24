using Workout.Api.Domain;
using Workout.Api.Data;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

public sealed class ProgramEditorTests
{
    [Fact]
    public async Task Inline_day_edit_can_keep_an_archived_movement_in_its_existing_slot()
    {
        await using var rig = await ProgramEditRig.Ready();
        var custom = new CustomExercise { UserId = rig.H.Db.CurrentUser!.Value, Name = "Old row" };
        rig.H.Db.CustomExercises.Add(custom);
        await rig.H.Db.SaveChangesAsync();
        var template = await rig.H.Templates.Create(
            Harness.Template("Pull", Harness.Exercise(custom.Id, custom.Name, Harness.Set(8, 10))), null, 1, 0, default);
        custom.Archived = true;
        await rig.H.Db.SaveChangesAsync();
        var saved = await rig.H.Templates.Update(template.Id,
            new TemplateInput("Pull day", null, null, ProgramEditRig.ToDay(template).Exercises, template.Revision, null), default);

        Assert.Equal("Pull day", saved.Name);
        Assert.Equal(custom.Id, Assert.Single(saved.Exercises).ExerciseId);
    }

    [Fact]
    public async Task Inline_day_edit_preserves_existing_slots_and_invalidates_the_program_revision()
    {
        await using var rig = await ProgramEditRig.Ready();
        var program = await ProgramEditRig.Library(rig);
        var day = ProgramEditRig.Day(program, "W2 A");
        var existing = Assert.Single(day.Exercises);
        var input = ProgramEditRig.ToDay(day);
        var newSlot = Harness.Exercise(rig.Squat, "Back squat", Harness.Set(8, 10));
        var request = new TemplateInput(day.Name, day.Focus, day.Note, [newSlot, input.Exercises.Single()],
            day.Revision, null, day.Block, day.Phase, day.PhaseWeek, day.IsRestDay);

        var updated = await rig.H.Templates.Update(day.Id, request, default);

        Assert.Equal(2, updated.Exercises.Count);
        Assert.Equal(existing.Id, updated.Exercises[1].Id);
        Assert.NotEqual(existing.SlotKey, updated.Exercises[0].SlotKey);
        Assert.False(updated.Exercises[0].CanRestore);
        Assert.True((await rig.H.Programs.Get(program.Id, default)).Revision > program.Revision);
        var error = await Assert.ThrowsAsync<DomainException>(() =>
            rig.H.Templates.Update(day.Id, request with { Revision = updated.Revision, IsRestDay = true, Exercises = [] }, default));
        Assert.Equal(409, error.Status);
    }
    [Fact]
    public async Task CustomProgramCreation_IsStandbyAndReplayProof()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench-press", "Barbell bench press", "Chest", "Barbell", []));
        var exerciseId = await h.ExerciseId("bench-press");
        var exercise = new DraftExercise(Guid.NewGuid(), "Barbell bench press", exerciseId, null,
            [new DraftSet(8, 10, 8, 90, null, null, null)]);
        var idempotencyId = Guid.NewGuid();
        var input = new ProgramEditorCreateInput(new ProgramDraft("Custom plan", [Day("Upper", [exercise])]), idempotencyId);

        var program = await h.ProgramEditor.CreateProgram(input, default);

        Assert.False(program.Active);
        Assert.Equal(ProgramLifecycle.Standby, program.LifecycleStatus);
        Assert.Single(program.Workouts);
        // The same request replayed opens the program it made rather than creating a second one.
        Assert.Equal(program.Id, (await h.ProgramEditor.CreateProgram(input, default)).Id);
        Assert.Single(h.Db.Programs);
        var changed = input with { Draft = input.Draft with { ProgramName = "Another plan" } };
        Assert.Equal(409, (await Assert.ThrowsAsync<DomainException>(
            () => h.ProgramEditor.CreateProgram(changed, default))).Status);
    }

    [Fact]
    public async Task ProgramDocument_RejectsPayloadsOverTheRequestLimit()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var days = Enumerable.Range(1, 30).Select(week => Day("Day", Enumerable.Range(0, 40).Select(_ =>
            new DraftExercise(Guid.NewGuid(), "Exercise", null, new string('n', 1000), [])).ToList(), week)).ToList();

        var error = await Assert.ThrowsAsync<DomainException>(() => h.ProgramEditor.CreateProgram(
            new ProgramEditorCreateInput(new ProgramDraft("Plan", days)), default));

        Assert.Equal(413, error.Status);
    }

    [Fact]
    public async Task ProgramCreation_RequiresContiguousWeeksAndMappedExercises()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var gaps = new ProgramDraft("Gapped plan", [Day("Day 1", [], 1), Day("Day 3", [], 3)]);
        Assert.Equal(422, (await Assert.ThrowsAsync<DomainException>(() => h.ProgramEditor.CreateProgram(
            new ProgramEditorCreateInput(gaps), default))).Status);

        var duplicateBlockName = new ProgramDraft("Duplicate blocks", [
            Day("Day 1", [], 1),
            Day("Day 2", [], 2) with { BlockId = Guid.NewGuid() }
        ]);
        Assert.Equal(422, (await Assert.ThrowsAsync<DomainException>(() => h.ProgramEditor.CreateProgram(
            new ProgramEditorCreateInput(duplicateBlockName), default))).Status);

        var unmappedExercise = new DraftExercise(Guid.NewGuid(), "Not selected", null, null,
            [new DraftSet(8, 10, 8, 90, null, null, null)]);
        Assert.Equal(422, (await Assert.ThrowsAsync<DomainException>(() => h.ProgramEditor.CreateProgram(
            new ProgramEditorCreateInput(new ProgramDraft("Unmapped plan", [Day("Upper", [unmappedExercise])])), default))).Status);
    }

    [Fact]
    public async Task ProgramDocument_RejectsMalformedWeekAndBlockIdentities()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        var mismatchedWeek = new ProgramDraft("Mixed identities", [
            Day("Day 1", [], 1),
            Day("Day 2", [], 1) with { WeekId = Guid.NewGuid() }
        ]);

        var error = await Assert.ThrowsAsync<DomainException>(() => h.ProgramEditor.CreateProgram(
            new ProgramEditorCreateInput(mismatchedWeek), default));

        Assert.Equal(400, error.Status);
    }

    [Fact]
    public async Task ExerciseRestSeconds_RoundTripsThroughTemplateAndSession()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench-press", "Barbell bench press", "Chest", "Barbell", []));
        var exerciseId = await h.ExerciseId("bench-press");
        var exercise = new DraftExercise(Guid.NewGuid(), "Barbell bench press", exerciseId, null,
            [new DraftSet(8, 10, 8, 90, null, null, null)], RestSeconds: 120);
        var input = new ProgramEditorCreateInput(new ProgramDraft("Rest plan", [Day("Upper", [exercise])]));

        var program = await h.ProgramEditor.CreateProgram(input, default);
        var template = Assert.Single(program.Workouts);
        var templateExercise = Assert.Single(template.Exercises);
        Assert.Equal(120, templateExercise.RestSeconds);

        var stored = h.Db.Programs.Single(candidate => candidate.Id == program.Id);
        stored.Active = true;
        stored.LifecycleStatus = ProgramLifecycle.Active;
        stored.Revision++;
        await h.Db.SaveChangesAsync();
        await h.Programs.List(default);

        var session = await h.Workouts.Start(template.Id, null, default);
        var sessionExercise = Assert.Single(session.Exercises);
        Assert.Equal(120, sessionExercise.RestSeconds);
    }

    private static DraftWorkout Day(string name, List<DraftExercise> exercises, int week = 1)
        => new(Guid.NewGuid(), week, name, null, null, exercises, Block: "Block 1", BlockId: BlockId,
            WeekId: Guid.Parse($"00000000-0000-0000-0000-{week:D12}"));

    private static readonly Guid BlockId = Guid.Parse("00000000-0000-0000-0000-000000000001");
}
