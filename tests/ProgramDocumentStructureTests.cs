using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// How days, weeks, phases and supersets in a document become the program, whatever numbering the source prints.
public sealed class ProgramDocumentStructureTests
{
    private static async Task<Harness> Ready()
    {
        var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null),
            new SeedExercise("squat", "Squat", "Quads", "Barbell", null),
            new SeedExercise("smith", "Smith machine bench press", "Chest", "Machine", null));
        return h;
    }

    private static async Task<ProgramView> Created(Harness h, string json)
    {
        var result = await h.Documents().Create(json, Guid.NewGuid(), default);
        Assert.True(result.Created is not null, Json.Write(result.Refused));
        return await h.Programs.Get(result.Created!.ProgramId, default);
    }

    private static async Task<ProgramView> Created(string json)
    {
        await using var h = await Ready();
        return await Created(h, json);
    }

    private static string Row(string name, string group = "", string extra = "")
        => $$"""{"sourceName":"{{name}}","sequenceGroup":"{{group}}"{{extra}},"sets":[{"repMin":8,"repMax":10}]}""";

    /// Rows alternate between two movements, so only the labels are being tested.
    private static string Labelled(string labels)
        => string.Join(",", labels.Split(',').Select((label, index) => Row(index % 2 == 0 ? "Bench press" : "Squat", label)));

    [Theory]
    [InlineData("A1,A2,,b1,b2,b3", "A,A,,b,b,b")] // A printed A1/A2 pair is one superset, not two groups of one.
    [InlineData("A1,A2,A1,A2", "A,A,B,B")]        // A second pair with the same numbers is its own superset.
    [InlineData("A,A,A1,A2", "A,A,B,B")]          // Numbers never join a group that already uses the letter.
    [InlineData("A,A,,A,A,B,B", "A,A,,C,C,B,B")]  // A label reused later in the day takes the next free letter.
    public async Task Superset_labels_are_read_the_way_programs_print_them(string printed, string expected)
        => Assert.Equal(expected, string.Join(",", (await Created(ProgramDocumentFixture.OneDay(Labelled(printed)))).Workouts.Single().Exercises.Select(exercise => exercise.SequenceGroup)));

    [Fact]
    public async Task A_numbered_label_with_no_partner_is_refused()
    {
        await using var h = await Ready();
        var view = await h.Documents().Check(ProgramDocumentFixture.OneDay(Labelled("A1,")), default);
        Assert.Contains("at least two exercises", Assert.Single(view.Errors).Message);
    }

    [Fact]
    public async Task Phases_that_alternate_week_by_week_count_their_own_weeks_and_keep_the_program_weeks()
    {
        var days = Enumerable.Range(1, 6).Select(week => ProgramDocumentFixture.Day(week, extra: $",\"phase\":\"{(week % 2 == 1 ? "Odd Week" : "Even Week - Upper/Lower")}\""));
        var program = await Created(ProgramDocumentFixture.Program(string.Join(",", days)));
        Assert.Equal([1, 2, 3, 4, 5, 6], program.Workouts.Select(day => day.Week));
        Assert.All(program.Workouts, day => Assert.Equal(1, day.PhaseWeek));
    }

    [Fact]
    public async Task Days_of_different_blocks_inside_one_week_stay_in_that_week()
    {
        string Day(string block, int week) => ProgramDocumentFixture.Day(week, name: block, extra: $",\"block\":\"{block}\"");
        var program = await Created(ProgramDocumentFixture.Program(string.Join(",", Day("Strength", 1), Day("Size", 1), Day("Strength", 2), Day("Size", 2))));
        Assert.Equal([1, 1, 2, 2], program.Workouts.Select(day => day.Week));
    }

    [Fact]
    public async Task A_longer_cycle_that_every_week_repeats_is_kept_whole_without_being_declared()
    {
        var days = Enumerable.Range(1, 2).SelectMany(week => Enumerable.Range(1, 10).Select(day => ProgramDocumentFixture.Day(week, name: $"Day {day}")));
        var program = await Created(ProgramDocumentFixture.Program(string.Join(",", days)));
        Assert.All(program.Workouts.GroupBy(day => day.Week), week => Assert.Equal(10, week.Count()));
    }

    [Fact]
    public async Task Every_listed_substitution_survives_for_the_swap_picker()
    {
        string[] names = ["Dumbbell press", "Machine press", "Push-up", "Cable fly", "Dip", "Floor press"];
        var listed = string.Join(",", names.Select(name => $"\"{name}\""));
        var program = await Created(ProgramDocumentFixture.OneDay(Row("Bench press", extra: $",\"substitutions\":[{listed}]")));
        Assert.Equal(names, program.Workouts.Single().Exercises.Single().Substitutions!);
    }

    [Theory]
    [InlineData("http://bit.ly/jeffmacrofactorworkouts")]
    [InlineData("https://journals.lww.com/acsm-msse/fulltext/2011/07000/exercise.aspx")]
    [InlineData("javascript:alert(1)")]
    [InlineData("https://youtube.com.evil.test/watch?v=1")]
    [InlineData("file:///etc/passwd")]
    public async Task A_demonstration_that_is_not_a_known_video_is_refused(string url)
    {
        await using var h = await Ready();
        var view = await h.Documents().Check(ProgramDocumentFixture.OneDay(Row("Bench press", extra: $",\"demoUrl\":\"{url}\"")), default);
        Assert.Equal("$.program.days[0].exercises[0].demoUrl", Assert.Single(view.Errors).Path);
    }

    [Fact]
    public async Task Printed_demonstrations_follow_the_exercise_through_a_swap_and_back()
    {
        const string original = "https://youtu.be/original", alternative = "https://youtu.be/alternative", smith = "Smith machine bench press";
        await using var h = await Ready();
        var program = await Created(h, ProgramDocumentFixture.OneDay(Row("Bench press",
            extra: $",\"substitutions\":[\"{smith}\"],\"demoUrl\":\"{original}\",\"demoLinks\":{{\"{smith}\":\"{alternative}\"}}") + "," + Row("Squat")));
        var day = program.Workouts.Single();
        Assert.Equal([original, null], day.Exercises.Select(exercise => exercise.DemoUrl));

        var swapped = await h.Templates.Swap(day.Id, new TemplateSubstitutionInput(day.Exercises[0].Id, null, await h.ExerciseId("smith"), smith, Revision: day.Revision), default);
        Assert.Equal(alternative, swapped.Template.Exercises[0].DemoUrl);
        var restored = await h.Templates.RestoreSubstitution(day.Id, new TemplateSubstitutionRestoreInput(swapped.Template.Exercises[0].Id, null, Revision: swapped.Template.Revision), default);
        Assert.Equal(original, restored.Template.Exercises[0].DemoUrl);
    }

    [Fact]
    public async Task A_program_can_be_created_while_a_workout_is_open()
    {
        await using var h = await Ready();
        var plan = await h.Templates.Create(new TemplateInput("Push", null, null, [new TemplateExerciseInput(await h.ExerciseId("bench"), "Bench press", null, [Harness.Set(8, 10)])], null, null), null, 1, 0, default);
        var session = await h.Workouts.Start(plan.Id, null, default);
        var program = await Created(h, ProgramDocumentFixture.OneDay());
        Assert.False(program.Active);
        Assert.Equal(session.Id, (await h.Workouts.Active(default))!.Id);
    }
}
