using Microsoft.EntityFrameworkCore;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// How an agent's written exercise names reach the library, and what a confirmed link teaches.
public sealed class ProgramDocumentLinkTests
{
    private static async Task<Harness> Ready()
    {
        var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null),
            new SeedExercise("incline", "Incline press", "Chest", "Dumbbell", null),
            new SeedExercise("squat", "Squat", "Quads", "Barbell", null),
            new SeedExercise("front-squat", "Front squat", "Quads", "Barbell", null),
            new SeedExercise("db-row", "Dumbbell row", "Back", "Dumbbell", null),
            new SeedExercise("pause-bench", "Pause bench press", "Chest", "Barbell", null));
        return h;
    }

    private static string One(string exercise) => ProgramDocumentFixture.OneDay(exercise);

    private static string Row(string name, string extra = "") => $$"""{"sourceName":"{{name}}"{{extra}},"sets":[{"repMin":8,"repMax":10,"targetRpe":8,"restSeconds":90}]}""";

    [Fact]
    public async Task Matching_says_linked_check_or_none_with_candidates()
    {
        await using var h = await Ready();
        var matches = (await h.Documents().Match(["Bench Press", "DB Row", "Smith Machine Incline Press", "Moon walk", "Your choice squat"], default))
            .ToDictionary(match => match.Name);

        Assert.Equal((ExerciseMatchStatus.Linked, "Bench press"), (matches["Bench Press"].Status, matches["Bench Press"].ExerciseName));
        Assert.Equal((ExerciseMatchStatus.Linked, "Dumbbell row"), (matches["DB Row"].Status, matches["DB Row"].ExerciseName));
        var check = matches["Smith Machine Incline Press"];
        Assert.Equal(ExerciseMatchStatus.Check, check.Status);
        Assert.Null(check.ExerciseId);
        Assert.Contains("smith machine", check.Reason);
        Assert.Equal("Incline press", check.Candidates[0].Name);
        Assert.Equal((ExerciseMatchStatus.None, 0), (matches["Moon walk"].Status, matches["Moon walk"].Candidates.Count));
        var choice = matches["Your choice squat"];
        Assert.Equal(ExerciseMatchStatus.None, choice.Status);
        Assert.Contains("Ask", choice.Reason);
        Assert.Contains(choice.Candidates, candidate => candidate.Name == "Squat");
        Assert.All(matches.Values, match => Assert.True(match.Candidates.Count <= 5));
    }

    [Fact]
    public async Task A_spelling_two_exercises_share_is_ambiguous()
    {
        await using var h = await Ready();
        await h.Seed(new SeedExercise("db-press", "DB Floor Press", "Chest", "Dumbbell", null),
            new SeedExercise("dumbbell-press", "Floor Press Dumbbell", "Chest", "Dumbbell", null));
        var match = Assert.Single(await h.Documents().Match(["DBs Floor Press"], default));
        Assert.Equal(ExerciseMatchStatus.Ambiguous, match.Status);
        Assert.Equal(2, match.Candidates.Count(candidate => candidate.Name.Contains("Floor")));
    }

    [Fact]
    public async Task An_uncertain_name_blocks_creation_until_the_agent_names_the_exercise()
    {
        await using var h = await Ready();
        var refused = await h.Documents().Create(One(Row("Smith Machine Incline Press")), Guid.NewGuid(), default);
        var unresolved = Assert.Single(refused.Refused!.Unresolved);
        Assert.Equal((ExerciseMatchStatus.Check, 1), (unresolved.Status, unresolved.Occurrences));
        Assert.Equal(["$.program.days[0].exercises[0]"], unresolved.Paths);
        Assert.Empty(refused.Refused.Errors);

        var incline = await h.ExerciseId("incline");
        var created = await h.Documents().Create(One(Row("Smith Machine Incline Press", $",\"exerciseId\":\"{incline}\"")), Guid.NewGuid(), default);
        var program = await h.Programs.Get(created.Created!.ProgramId, default);
        var exercise = program.Workouts[0].Exercises[0];
        Assert.Equal((incline, "Smith Machine Incline Press"), (exercise.ExerciseId!.Value, exercise.SourceName));
        // The agent chose this link itself; without the user's confirmation it teaches nothing.
        Assert.Empty(await h.Db.ExerciseNameChoices.ToListAsync());
    }

    [Fact]
    public async Task A_confirmed_link_is_remembered_and_the_librarys_own_pick_forgets_it()
    {
        await using var h = await Ready();
        var squat = await h.ExerciseId("squat");
        var taught = await h.Documents().Create(One(Row("Front squat", $",\"exerciseId\":\"{squat}\",\"rememberLink\":true")), Guid.NewGuid(), default);
        Assert.Contains(taught.Created!.Notes, note => note.Contains("Later programs") && note.Contains("Front squat"));

        var match = Assert.Single(await h.Documents().Match(["front-squat"], default));
        Assert.Equal((ExerciseMatchStatus.Linked, squat), (match.Status, match.ExerciseId));
        Assert.Contains("before", match.Reason);
        var next = await h.Documents().Check(One(Row("Front squat")), default);
        Assert.Contains(next.Links, link => link.ExerciseId == squat);
        Assert.Contains(next.Notes, note => note.Contains("Front squat") && note.Contains("before"));

        var front = await h.ExerciseId("front-squat");
        var forgotten = await h.Documents().Create(One(Row("Front squat", $",\"exerciseId\":\"{front}\",\"rememberLink\":true")), Guid.NewGuid(), default);
        // The library links the name this way by itself, so there is nothing to remember.
        Assert.DoesNotContain(forgotten.Created!.Notes, note => note.Contains("Later programs"));
        Assert.Empty(await h.Db.ExerciseNameChoices.ToListAsync());
    }

    [Fact]
    public async Task One_name_linked_two_ways_is_created_but_not_remembered()
    {
        await using var h = await Ready();
        var squat = await h.ExerciseId("squat");
        var front = await h.ExerciseId("front-squat");
        var result = await h.Documents().Create(One(Row("Knee bend", $",\"exerciseId\":\"{squat}\",\"rememberLink\":true") + ","
            + Row("Knee bend", $",\"exerciseId\":\"{front}\",\"rememberLink\":true")), Guid.NewGuid(), default);
        Assert.NotNull(result.Created);
        Assert.Contains(result.Created!.Notes, note => note.Contains("Knee bend") && note.Contains("not remembered"));
        Assert.Empty(await h.Db.ExerciseNameChoices.ToListAsync());
    }

    [Fact]
    public async Task Paused_reps_take_the_paused_movement_unless_the_agent_named_one()
    {
        await using var h = await Ready();
        const string paused = ",\"notes\":\"Pause 1 second at the bottom of each rep.\"";
        async Task<TemplateExerciseView> First(string extra)
        {
            var result = await h.Documents().Create(One(Row("Bench press", paused + extra)), Guid.NewGuid(), default);
            return (await h.Programs.Get(result.Created!.ProgramId, default)).Workouts[0].Exercises[0];
        }
        Assert.Equal(await h.ExerciseId("pause-bench"), (await First("")).ExerciseId);
        var bench = await h.ExerciseId("bench");
        var named = await First($",\"exerciseId\":\"{bench}\"");
        Assert.Equal(bench, named.ExerciseId);
        Assert.Contains("Pause set", named.Sets[0].Notes);
    }

    [Fact]
    public async Task Another_accounts_custom_exercise_cannot_be_linked()
    {
        await using var h = await Ready();
        var custom = await new ExerciseService(h.Db).Create(new CustomExerciseInput("Alice press", "Chest", "Machine"), default);
        Assert.Equal(ExerciseMatchStatus.Linked, Assert.Single(await h.Documents().Match(["Alice press"], default)).Status);

        await h.SignIn("bob");
        var result = await h.Documents().Create(One(Row("Alice press", $",\"exerciseId\":\"{custom.Id}\"")), Guid.NewGuid(), default);
        Assert.Equal("$.program.days[0].exercises[0].exerciseId", Assert.Single(result.Refused!.Errors).Path);
    }
}
