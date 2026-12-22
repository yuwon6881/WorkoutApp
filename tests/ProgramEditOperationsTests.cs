using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;
using static Workout.Tests.ProgramEditRig;

namespace Workout.Tests;

/// Rarer edits to a saved program or workout: swaps on linked days, timed exercises, restoring a
/// changed exercise, and links typed with nothing in them.
public sealed class ProgramEditOperationsTests
{
    private static async Task<(Harness H, Guid Bench, Guid Incline, Guid Plank)> Start()
    {
        var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Barbell bench press", "Chest", "Barbell", null),
            new SeedExercise("incline", "Incline dumbbell press", "Chest", "Dumbbell", null),
            new SeedExercise("plank", "Plank", "Core", "Bodyweight", null) { TrackingMode = "duration" });
        return (h, await h.ExerciseId("bench"), await h.ExerciseId("incline"), await h.ExerciseId("plank"));
    }

    private static TemplateExerciseInput Bench(Guid id, string? role = "press")
        => Harness.Exercise(id, "Barbell bench press", Harness.Set(8, 10)) with { RepeatRole = role };

    /// Three weekly pushes, each the same workout with the same bench press.
    private static ProgramInput Linked(Guid bench) => new("Linked", Enumerable.Range(1, 3).Select(week =>
        new ProgramWorkoutInput(week, $"Push {week}", null, null, [Bench(bench)], "Block", "Base", week, false, null, "Push")).ToList());

    private static Task<ProgramView> Save(Harness h, ProgramView program, IEnumerable<ProgramEditDayInput> days)
        => h.ProgramEditor.UpdateProgram(program.Id, new ProgramEditInput(program.Name, program.Revision, days.ToList(), Guid.NewGuid()), default);

    private static ProgramEditDayInput Swapped(TemplateView day, Guid id, string name)
        => ToDay(day) with { Exercises = [ToDay(day).Exercises[0] with { ExerciseId = id, SourceName = name }] };

    [Fact]
    public async Task An_exercise_can_be_swapped_on_one_of_its_linked_days()
    {
        var (h, bench, incline, _) = await Start();
        await using var _h = h;
        var program = await h.Programs.Create(Linked(bench), false, null, default);

        var saved = await Save(h, program, program.Workouts.Select(day => day.Week == 2 ? Swapped(day, incline, "Incline dumbbell press") : ToDay(day)));

        Assert.Equal([bench, incline, bench], saved.Workouts.Select(day => day.Exercises.Single().ExerciseId!.Value));
        // The swap is now part of the plan, so it does not stand in the way of a later edit.
        var renamed = await Save(h, saved, saved.Workouts.Select(day => day.Week == 3 ? ToDay(day) with { Name = "Push again" } : ToDay(day)));
        Assert.Equal("Push again", renamed.Workouts[2].Name);
    }

    [Fact]
    public async Task An_exercise_can_be_swapped_for_the_rest_of_an_active_program()
    {
        var (h, bench, incline, _) = await Start();
        await using var _h = h;
        var program = await h.Programs.Create(Linked(bench), true, null, default);
        await Complete(h, program.Workouts[0].Id);
        program = await h.Programs.Get(program.Id, default);

        var saved = await Save(h, program, program.Workouts.Select(day => day.Week == 1 ? ToDay(day) : Swapped(day, incline, "Incline dumbbell press")));

        Assert.Equal([bench, incline, incline], saved.Workouts.Select(day => day.Exercises.Single().ExerciseId!.Value));
    }

    [Fact]
    public async Task A_link_typed_on_a_different_exercise_is_still_refused()
    {
        var (h, bench, incline, _) = await Start();
        await using var _h = h;
        var program = await h.Programs.Create(Linked(bench), false, null, default);
        var mislabelled = Harness.Exercise(incline, "Incline dumbbell press", Harness.Set(8, 10)) with { RepeatRole = "press" };
        var days = program.Workouts.Select(ToDay).ToList();
        days[2] = days[2] with { Exercises = [mislabelled] };

        var error = await Assert.ThrowsAsync<DomainException>(() => Save(h, program, days));

        Assert.Equal(422, error.Status);
        Assert.Contains("different exercises", error.Message);
    }

    [Fact]
    public async Task One_program_day_saved_on_its_own_may_swap_a_linked_exercise_too()
    {
        var (h, bench, incline, _) = await Start();
        await using var _h = h;
        var program = await h.Programs.Create(Linked(bench), false, null, default);
        var day = program.Workouts[1];

        var saved = await h.Templates.Update(day.Id, new TemplateInput(day.Name, null, null, Swapped(day, incline, "Incline dumbbell press").Exercises,
            day.Revision, null, day.Block, day.Phase, day.PhaseWeek), default);

        Assert.Equal(incline, saved.Exercises.Single().ExerciseId);
    }

    [Fact]
    public async Task Links_left_empty_are_stored_as_none_and_are_not_a_change()
    {
        var (h, bench, _, _) = await Start();
        await using var _h = h;
        var program = await h.Programs.Create(new ProgramInput("Blank", [
            new ProgramWorkoutInput(1, "Push", null, null, [Bench(bench, null)], "Block", "Base", 1, false)]), false, null, default);
        var blank = ToDay(program.Workouts[0]) with { RepeatGroup = "", Exercises = [ToDay(program.Workouts[0]).Exercises[0] with { RepeatRole = " " }] };

        var untouched = await Save(h, program, [blank]);
        Assert.Equal(program.Revision, untouched.Revision);

        var linked = await Save(h, untouched, [blank with { RepeatGroup = " Push ", Exercises = [blank.Exercises[0] with { RepeatRole = " press " }] }]);
        Assert.Equal("Push", linked.Workouts[0].RepeatGroup);
        Assert.Equal("press", linked.Workouts[0].Exercises.Single().RepeatRole);
        var cleared = await Save(h, linked, [blank]);
        Assert.Null(cleared.Workouts[0].RepeatGroup);
        Assert.Null(cleared.Workouts[0].Exercises.Single().RepeatRole);
    }

    [Fact]
    public async Task Restoring_an_exercise_brings_back_everything_it_was_offered_for()
    {
        var (h, bench, _, plank) = await Start();
        await using var _h = h;
        var original = Harness.Exercise(bench, "Barbell bench press", Harness.Set(8, 10), Harness.Set(6, 8)) with { RestSeconds = 90, Note = "Pause", Substitutions = ["Push-up"] };
        var workout = await h.Templates.Create(Harness.Template("Push", original), null, 1, 0, default);
        var held = new TemplateExerciseInput(plank, "Plank", "Brace", [Harness.Set(30, 45, null)], null, ["Barbell bench press"], SlotKey: workout.Exercises.Single().SlotKey, RestSeconds: 30);
        var edited = await h.Templates.Update(workout.Id, new TemplateInput("Push", "Focus", null, [held], workout.Revision, null), default);
        Assert.True(edited.Exercises.Single().CanRestore);

        var result = await h.Templates.RestoreSubstitution(workout.Id,
            new TemplateSubstitutionRestoreInput(edited.Exercises.Single().Id, null, "slot", edited.Revision), default);

        var restored = result.Template.Exercises.Single();
        Assert.Equal((bench, "Pause", 90), (restored.ExerciseId!.Value, restored.Note, restored.RestSeconds!.Value));
        Assert.Equal([8, 6], restored.Sets.Select(set => set.RepMin!.Value));
        Assert.Equal(["Push-up"], restored.Substitutions);
        Assert.False(restored.CanRestore);
    }

    [Theory]
    [InlineData("pair")]
    [InlineData("order")]
    [InlineData("note")]
    public async Task A_workout_offers_its_default_after_any_change_to_its_exercises(string change)
    {
        var (h, bench, incline, _) = await Start();
        await using var _h = h;
        var workout = await h.Templates.Create(Harness.Template("Push", Bench(bench, null),
            Harness.Exercise(incline, "Incline dumbbell press", Harness.Set(8, 10))), null, 1, 0, default);
        Assert.False(workout.CanRestore);
        var (first, second) = (In(workout.Exercises[0]), In(workout.Exercises[1]));
        List<TemplateExerciseInput> next = change switch
        {
            "pair" => [first with { SequenceGroup = "A1" }, second with { SequenceGroup = "A2" }],
            "order" => [second, first],
            _ => [first with { Note = "Slow" }, second]
        };

        var edited = await h.Templates.Update(workout.Id, new TemplateInput("Push", "Focus", null, next, workout.Revision, null), default);
        Assert.True(edited.CanRestore);

        var restored = await h.Templates.RestoreTemplate(workout.Id, edited.Revision, null, default);
        Assert.False(restored.CanRestore);
        Assert.Equal(["Barbell bench press", "Incline dumbbell press"], restored.Exercises.Select(exercise => exercise.Name));
        Assert.All(restored.Exercises, exercise => Assert.Equal(("", ""), (exercise.SequenceGroup, exercise.Note)));

        static TemplateExerciseInput In(TemplateExerciseView e)
            => new(e.ExerciseId, e.SourceName, e.Note, e.Sets, e.SequenceGroup, e.Substitutions, e.SourcePage, e.SlotKey, e.RestSeconds);
    }

    [Fact]
    public async Task Restoring_a_program_day_keeps_its_repeat_links()
    {
        var (h, bench, _, _) = await Start();
        await using var _h = h;
        var program = await h.Programs.Create(Linked(bench), false, null, default);

        var restored = await h.Templates.RestoreTemplate(program.Workouts[0].Id, null, null, default);

        Assert.Equal(("Push", "press"), (restored.RepeatGroup, restored.Exercises.Single().RepeatRole));
    }

    [Fact]
    public async Task A_refused_set_names_its_exercise()
    {
        var (h, bench, incline, _) = await Start();
        await using var _h = h;
        var program = await h.Programs.Create(new ProgramInput("Push", [new ProgramWorkoutInput(1, "Push", null, null,
            [Bench(bench, null), Harness.Exercise(incline, "Incline dumbbell press", Harness.Set(8, 10))], "Block", "Base", 1, false)]), false, null, default);
        Assert.True(program.EffortRequired);
        var day = ToDay(program.Workouts[0]);

        var error = await Assert.ThrowsAsync<DomainException>(() => Save(h, program,
            [day with { Exercises = [day.Exercises[0], day.Exercises[1] with { Sets = [Harness.Set(8, 10, null) with { Notes = "Dropset" }] }] }]));

        Assert.StartsWith("Incline dumbbell press: ", error.Message);
    }

    [Fact]
    public async Task A_timed_exercise_keeps_its_seconds_set_types_and_place_into_the_workout()
    {
        var (h, bench, _, plank) = await Start();
        await using var _h = h;
        var program = await h.Programs.Create(new ProgramInput("Timed", [new ProgramWorkoutInput(1, "Core", null, null,
            [Harness.Exercise(plank, "Plank", Harness.Set(1200, 1800, null)), Bench(bench, null)], "Block", "Base", 1, false)]), true, null, default);
        var day = ToDay(program.Workouts[0]);
        var sets = new List<SetPrescription> { Harness.Set(20, 20, null) with { Warmup = true }, Harness.Set(60, 90, null), Harness.Set(60, 90, null) with { Notes = "Dropset" } };

        var saved = await Save(h, program, [day with { Exercises = [day.Exercises[1] with { SequenceGroup = "A1" }, day.Exercises[0] with { Sets = sets, SequenceGroup = "A2" }] }]);
        var session = await h.Workouts.Start(saved.Workouts[0].Id, null, default);

        Assert.Equal(["Barbell bench press", "Plank"], session.Exercises.Select(exercise => exercise.Name));
        var held = session.Exercises[1];
        Assert.Equal(("duration", "A2"), (held.TrackingMode, held.SequenceGroup));
        Assert.Equal([20, 90, 90], held.Prescription.Select(set => set.RepMax!.Value));
        Assert.Equal([true, false, false], held.Sets.Select(set => set.Warmup));
    }
}
