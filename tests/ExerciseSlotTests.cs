using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// Which rows of a program are the same recurring slot, and which written names are the same movement.
public sealed class ExerciseSlotTests
{
    /// Jeff Nippard's Upper/Lower prints one "UPPER BODY WEAK POINT 1" placeholder in 27 places on
    /// six differently titled days, at shifting positions, and the trailing ordinal is copied only
    /// some of the time. It is still one decision, so it is one slot.
    [Fact]
    public void One_placeholder_is_one_slot_however_the_document_places_it()
    {
        var draft = Assign(
            Day(1, "Upper #1", "Barbell Bench Press", "UPPER BODY WEAK POINT 1"),
            Day(1, "Lower #1", "Back Squat", "LOWER BODY WEAK POINT 1"),
            Day(2, "Upper #2", "Dip", "Lat Pulldown", "Upper Body Weak Point"),
            Day(2, "Lower #2", "Deadlift", "LOWER BODY WEAK POINT"));
        Assert.Equal(1, Distinct(Slots(draft, "Upper body weak point")));
        Assert.Equal(1, Distinct(Slots(draft, "Lower body weak point")));
        Assert.NotEqual(Slots(draft, "Upper body weak point")[0], Slots(draft, "Lower body weak point")[0]);
    }

    [Theory]
    [InlineData("UPPER BODY WEAK POINT 1", "UPPER BODY WEAK POINT 2")]
    [InlineData("Your choice", "Your choice")]
    [InlineData("Weak point 1", "Weak point")]
    public void Two_placeholders_in_one_day_are_two_slots_that_recur_together(string first, string second)
    {
        var draft = Assign(Day(1, "Upper", first, second), Day(2, "Upper", first, second));
        Assert.All(draft.Workouts, day => Assert.Equal(2, Distinct(day.Exercises.Select(exercise => exercise.SlotKey))));
        Assert.Equal(draft.Workouts[0].Exercises.Select(exercise => exercise.SlotKey), draft.Workouts[1].Exercises.Select(exercise => exercise.SlotKey));
    }

    [Fact]
    public async Task A_day_with_two_choices_of_the_same_name_becomes_a_program()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("curl", "Curl", "Biceps", "Dumbbell", null), new SeedExercise("raise", "Lateral raise", "Side delts", "Dumbbell", null));
        string Choice(Guid id) => $$"""{"sourceName":"Your choice","exerciseId":"{{id}}","sets":[{"repMin":8,"repMax":10}]}""";
        var result = await h.Documents().Create(ProgramDocumentFixture.OneDay($"{Choice(await h.ExerciseId("curl"))},{Choice(await h.ExerciseId("raise"))}"), Guid.NewGuid(), default);
        Assert.True(result.Created is not null, Json.Write(result.Refused));
    }

    /// A program with no printed day titles names each day for its week, and that must not split one session into one slot per week.
    [Fact]
    public void A_week_in_the_day_name_does_not_split_a_recurring_slot()
    {
        var draft = Assign(Day(1, "Week 1 day 3", "Anderson squat"), Day(2, "Week 2 day 3", "Barbell box squat"), Day(2, "Week 2 day 4", "Deadlift"));
        var slots = draft.Workouts.Select(day => day.Exercises.Single().SlotKey).ToList();
        Assert.Equal(slots[0], slots[1]);
        Assert.NotEqual(slots[1], slots[2]);
    }

    [Fact]
    public void Blocks_are_spelled_one_way_and_keep_their_own_slots()
    {
        var draft = Assign(Day(1, "Lower", "Squat") with { Block = "BLOCK 1" }, Day(2, "Lower", "Squat") with { Block = "Block  1" }, Day(3, "Lower", "Squat") with { Block = "Block 2" });
        Assert.Equal(["Block 1", "Block 1", "Block 2"], draft.Workouts.Select(day => day.Block));
        Assert.Equal(2, Distinct(Slots(draft, "Squat")));
    }

    [Theory]
    [InlineData("STRICT BENCH PRESS", "Strict bench press", true)]
    [InlineData("UPPER BODY WEAK POINT 1", "Upper Body Weak Point", true)]
    [InlineData("Strict bench press", "Seated face pull", false)]
    // A row the user added says nothing about its movement until it is renamed.
    [InlineData("New exercise", "New exercise", false)]
    public void A_written_name_is_one_movement_however_it_is_cased(string first, string second, bool same)
        => Assert.Equal(same, ExerciseSlots.MovementKey(first, Guid.NewGuid()) == ExerciseSlots.MovementKey(second, Guid.NewGuid()));

    private static ProgramDraft Assign(params DraftWorkout[] days) => ExerciseSlots.Assign(new ProgramDraft("Program", [.. days]));

    private static int Distinct(IEnumerable<Guid?> slots) => slots.Distinct().Count();

    private static List<Guid?> Slots(ProgramDraft draft, string name)
        => [.. draft.Workouts.SelectMany(day => day.Exercises).Where(exercise => exercise.SourceName.StartsWith(name, StringComparison.OrdinalIgnoreCase)).Select(exercise => exercise.SlotKey)];

    private static DraftWorkout Day(int week, string name, params string[] exercises)
        => new(Guid.NewGuid(), week, name, null, null, [.. exercises.Select(exercise => new DraftExercise(Guid.NewGuid(), exercise, null, null, [new DraftSet(6, 8, 8, 120, null, null, null)]))]);
}
