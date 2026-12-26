using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// What an agent's program document becomes, and what stops it from becoming a program.
public sealed class ProgramDocumentTests
{
    private const string Full = """
    {"version":2,"program":{"name":"Strength","days":[
      {"repeatGroup":"upper-a","week":1,"name":"Upper","block":"Base","phase":"Build","notes":"Reviewed","exercises":[
        {"sourceName":"Bench press","repeatRole":"top","sequenceGroup":"A","substitutions":["Dumbbell press"],"notes":"Controlled",
         "demoUrl":"https://youtu.be/abc123","demoLinks":{"Dumbbell press":"https://youtu.be/def456"},
         "sets":[{"repMin":8,"repMax":10,"targetRpe":8,"rir":"2","restSeconds":120,"tempo":"3-0-1","loadText":"70%","notes":"Slow","repsText":"8-10","restText":"2 min"}]},
        {"sourceName":"Squat","sequenceGroup":"A","sets":[{"type":"dropset","repMin":5,"repMax":5,"targetRpe":8,"restSeconds":90}]}]},
      {"week":1,"name":"Rest","isRestDay":true,"exercises":[]}
    ]}}
    """;

    private static async Task<Harness> Ready()
    {
        var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null),
            new SeedExercise("squat", "Squat", "Quads", "Barbell", null),
            new SeedExercise("incline", "Incline press", "Chest", "Dumbbell", null));
        return h;
    }

    private static async Task<ProgramView> Created(Harness h, string json)
    {
        var result = await h.Documents().Create(json, Guid.NewGuid(), default);
        Assert.True(result.Created is not null, Json.Write(result.Refused));
        return await h.Programs.Get(result.Created!.ProgramId, default);
    }

    [Fact]
    public async Task A_full_document_becomes_a_standby_program_with_every_prescription()
    {
        await using var h = await Ready();
        var program = await Created(h, Full);

        Assert.Equal("Strength", program.Name);
        Assert.False(program.Active);
        Assert.Equal(ProgramLifecycle.Standby, program.LifecycleStatus);
        Assert.False(program.EffortRequired);
        var upper = program.Workouts[0];
        Assert.Equal(("Base", "Build", 1, 1, "Reviewed"), (upper.Block, upper.Phase, upper.Week, upper.PhaseWeek, upper.Note));
        Assert.True(program.Workouts[1].IsRestDay);
        Assert.Equal(["Bench press", "Squat"], upper.Exercises.Select(exercise => exercise.SourceName));
        var bench = upper.Exercises[0];
        Assert.Equal(await h.ExerciseId("bench"), bench.ExerciseId);
        Assert.Equal(upper.Exercises[1].SequenceGroup, bench.SequenceGroup);
        Assert.Equal("Dumbbell press", Assert.Single(bench.Substitutions!));
        Assert.NotNull(bench.DemoUrl);
        Assert.Single(bench.DemoLinks!);
        var set = Assert.Single(bench.Sets);
        Assert.Equal((8, 10, 8.0, "2", 120, "3-0-1", "70%", "Slow"),
            (set.RepMin, set.RepMax, set.TargetRpe, set.Rir, set.RestSeconds, set.Tempo, set.LoadText, set.Notes));
        Assert.Contains("Dropset", Assert.Single(upper.Exercises[1].Sets).Notes);
    }

    [Fact]
    public async Task A_check_reports_the_shape_and_links_and_saves_nothing()
    {
        await using var h = await Ready();
        var view = await h.Documents().Check(Full, default);

        Assert.True(view.Ready, Json.Write(view));
        Assert.Equal((1, 1, 1, 2), (view.Program!.Weeks, view.Program.Workouts, view.Program.RestDays, view.Program.Exercises));
        Assert.Equal([2], view.Program.DaysPerWeek);
        Assert.Contains(view.Links, link => link.Name == "Bench press" && link.ExerciseName == "Bench press");
        Assert.Empty(await h.Programs.List(default));
        Assert.Empty(await h.Db.Receipts.ToListAsync());
    }

    [Fact]
    public async Task A_day_with_weeks_and_a_set_with_count_are_written_out()
    {
        await using var h = await Ready();
        const string bench = """{"sourceName":"Bench press","sets":[{"type":"warmup","count":2},{"repMin":5,"repMax":5,"targetRpe":8,"restSeconds":120,"count":3}]}""";
        const string squat = """{"sourceName":"Squat","sets":[{"repMin":5,"repMax":5,"targetRpe":8,"restSeconds":120}]}""";
        // Grouped by weekday, so the second block's weeks come before the first block's second day.
        var program = await Created(h, ProgramDocumentFixture.Program(string.Join(",",
            $$"""{"weeks":[1,2],"name":"Bench","repeatGroup":"bench","block":"Block 1","exercises":[{{bench}}]}""",
            $$"""{"weeks":[3,4],"name":"Bench","repeatGroup":"bench","block":"Block 2","exercises":[{{bench}}]}""",
            $$"""{"weeks":[1,2],"name":"Squat","repeatGroup":"squat","block":"Block 1","exercises":[{{squat}}]}""",
            $$"""{"weeks":[3,4],"name":"Squat","repeatGroup":"squat","block":"Block 2","exercises":[{{squat}}]}""")));

        Assert.Equal(4, program.Weeks);
        Assert.Equal(["1 Bench", "1 Squat", "2 Bench", "2 Squat", "3 Bench", "3 Squat", "4 Bench", "4 Squat"],
            program.Workouts.Select(day => $"{day.Week} {day.Name}"));
        Assert.All(program.Workouts.Where(day => day.Name == "Bench"), day =>
        {
            Assert.Equal([true, true, false, false, false], day.Exercises[0].Sets.Select(set => set.Warmup));
        });
        Assert.Equal(["Block 1", "Block 2"], program.Phases!.Select(phase => phase.Block));
    }

    [Theory]
    [InlineData("""{"week":1,"weeks":[1,2],"name":"A","exercises":[]}""", "$.program.days[0].weeks", "week or weeks")]
    [InlineData("""{"name":"A","exercises":[]}""", "$.program.days[0].week", "week")]
    [InlineData("""{"weeks":[],"name":"A","exercises":[]}""", "$.program.days[0].weeks", "at least one")]
    [InlineData("""{"weeks":[1,1],"name":"A","exercises":[]}""", "$.program.days[0].weeks", "once")]
    [InlineData("""{"weeks":[1,"2"],"name":"A","exercises":[]}""", "$.program.days[0].weeks", "whole numbers")]
    [InlineData("""{"week":105,"name":"A","exercises":[]}""", "$.program.days[0].week", "104")]
    public async Task Weeks_must_be_usable(string day, string path, string expected)
        => await Refused(ProgramDocumentFixture.Program(day), path, expected);

    [Fact]
    public async Task A_block_that_restarts_its_week_numbers_continues_or_is_refused_with_weeks()
    {
        await using var h = await Ready();
        string Block(string block, string weeks) => ProgramDocumentFixture.Day(1, extra: $",\"block\":\"{block}\"").Replace("\"week\":1", weeks);
        // Written out week by week, a restarted count is the printed convention and carries on.
        var program = await Created(h, ProgramDocumentFixture.Program(string.Join(",",
            Block("Block 1", "\"week\":1"), Block("Block 1", "\"week\":2"), Block("Block 2", "\"week\":1"), Block("Block 2", "\"week\":2"))));
        Assert.Equal([1, 2, 3, 4], program.Workouts.Select(day => day.Week));
        // With weeks the days are not in week order, so the same numbers would silently pile two blocks into one week.
        await Refused(ProgramDocumentFixture.Program(string.Join(",", Block("Block 1", "\"weeks\":[1,2]"), Block("Block 2", "\"weeks\":[1,2]"))),
            "$.program.days[1].weeks", "Block 2");
    }

    [Theory]
    [InlineData("{\"version\":2,", "$", "valid JSON")]
    [InlineData("", "$", "empty")]
    [InlineData("{\"version\":1,\"program\":{\"name\":\"x\",\"days\":[]}}", "$.version", "version 2")]
    [InlineData("{\"version\":2}", "$.program", "program")]
    [InlineData("{\"version\":2,\"program\":{\"name\":\"x\"}}", "$.program.days", "days")]
    [InlineData("{\"version\":2,\"program\":{\"name\":\"x\",\"name\":\"y\",\"days\":[]}}", "$.program.name", "duplicate")]
    public async Task Broken_documents_say_what_and_where(string document, string path, string expected)
        => await Refused(document, path, expected);

    [Theory]
    [InlineData("structure", "$.program.days[0].exercises[0].sets", "list")]
    [InlineData("domain", "$.program.days[0].exercises[0].sets[0].rir", "numeric RIR")]
    [InlineData("limit", "$.program.days[0].exercises[0].substitutions", "at most 6 substitutions")]
    [InlineData("required", "$.program.days[0].exercises[0].sourceName", "required")]
    [InlineData("unknown", "$.program.days[0].exercises[0].unexpected", "unsupported")]
    [InlineData("day-name", "$.program.days[0].name", "name")]
    [InlineData("exercise-notes", "$.program.days[0].exercises[0].notes", "1000")]
    [InlineData("no-sets", "$.program.days[0].exercises[0].sets", "at least one set")]
    [InlineData("demo", "$.program.days[0].exercises[0].demoLinks", "approved host")]
    [InlineData("set-type", "$.program.days[0].exercises[0].sets[0].type", "supported set type")]
    [InlineData("negative-reps", "$.program.days[0].exercises[0].sets[0]", "Reps")]
    [InlineData("count", "$.program.days[0].exercises[0].sets[0].count", "24")]
    [InlineData("dangling-superset", "$.program.days[0].exercises", "superset")]
    [InlineData("alternatives", "$.program.alternativeGroups", "Ask")]
    [InlineData("uncertainty", "$.program.days[0].exercises[0].uncertainty", "Check:")]
    [InlineData("bad-id", "$.program.days[0].exercises[0].exerciseId", "exerciseId")]
    [InlineData("unknown-id", "$.program.days[0].exercises[0].exerciseId", "not in the library")]
    [InlineData("remember-without-id", "$.program.days[0].exercises[0].rememberLink", "exerciseId")]
    public async Task Invalid_fields_report_where_and_how_to_fix_them(string family, string path, string expected)
    {
        var root = JsonNode.Parse(Full)!;
        var program = root["program"]!.AsObject();
        var exercise = program["days"]![0]!["exercises"]![0]!.AsObject();
        switch (family)
        {
            case "structure": exercise["sets"] = "wrong"; break;
            case "domain": exercise["sets"]![0]!["rir"] = "99"; break;
            case "limit": exercise["substitutions"] = new JsonArray("one", "two", "three", "four", "five", "six", "seven"); break;
            case "required": exercise.Remove("sourceName"); break;
            case "unknown": exercise["unexpected"] = 3; break;
            case "day-name": program["days"]![0]!["name"] = ""; break;
            case "exercise-notes": exercise["notes"] = new string('x', 1001); break;
            case "no-sets": exercise["sets"] = new JsonArray(); break;
            case "demo": exercise["demoLinks"]!["Dumbbell press"] = "https://example.com/video"; break;
            case "set-type": exercise["sets"]![0]!["type"] = "mystery"; break;
            case "negative-reps": exercise["sets"]![0]!["repMin"] = -1; break;
            case "count": exercise["sets"]![0]!["count"] = 25; break;
            case "dangling-superset": program["days"]![0]!["exercises"]![1]!["sequenceGroup"] = ""; break;
            case "alternatives": program["alternativeGroups"] = new JsonArray(); break;
            case "uncertainty": exercise["uncertainty"] = new JsonObject { ["flag"] = true }; break;
            case "bad-id": exercise["exerciseId"] = "bench"; break;
            case "unknown-id": exercise["exerciseId"] = Guid.NewGuid().ToString(); break;
            case "remember-without-id": exercise["rememberLink"] = true; break;
        }
        await Refused(root.ToJsonString(), path, expected);
    }

    [Fact]
    public async Task Every_problem_is_reported_in_one_reply()
    {
        await using var h = await Ready();
        var view = await h.Documents().Check(ProgramDocumentFixture.Program(string.Join(",",
            ProgramDocumentFixture.Day(1, """{"sourceName":"Bench press","sets":[{"rir":"99"}]},{"sourceName":"Squat","sets":[{"type":"mystery"}]}"""),
            ProgramDocumentFixture.Day(2, """{"sourceName":"Bench press","sets":[{"repMin":5}]},{"sourceName":"Moon walk","sets":[{}]}"""))), default);

        Assert.False(view.Ready);
        Assert.Equal(["$.program.days[0].exercises[0].sets[0].rir", "$.program.days[0].exercises[1].sets[0].type", "$.program.days[1].exercises[0].sets[0]"],
            view.Errors.Select(error => error.Path));
        Assert.Equal("Moon walk", Assert.Single(view.Unresolved).Name);
    }

    [Theory]
    [InlineData("1,2,4", "$.program.days[2]", "Week 3 has no days")]
    [InlineData("2,3", "$.program.days[0]", "count from 1")]
    public async Task A_missing_week_is_refused(string weeks, string path, string expected)
        => await Refused(ProgramDocumentFixture.Program(string.Join(",", weeks.Split(',').Select(week => ProgramDocumentFixture.Day(int.Parse(week))))), path, expected);

    [Fact]
    public async Task An_overfull_week_is_refused_unless_the_source_prints_a_longer_cycle()
    {
        string Days(int week, int count) => string.Join(",", Enumerable.Range(1, count).Select(day => ProgramDocumentFixture.Day(week, name: $"Day {day}")));
        await Refused(ProgramDocumentFixture.Program($"{Days(1, 9)},{Days(2, 3)}"), "$.program.days[7]", "sourceWeekDays");
        await using var h = await Ready();
        var program = await Created(h, ProgramDocumentFixture.Program($"{Days(1, 9)},{Days(2, 3)}", extra: ",\"sourceWeekDays\":9"));
        Assert.Equal(12, program.Workouts.Count);
    }

    [Fact]
    public async Task A_contradiction_blocks_until_it_is_kept_and_its_path_is_the_one_sent()
    {
        await using var h = await Ready();
        const string exercise = """
        {"sourceName":"Bench press","notes":"Take all sets and go to failure.","sets":[{"type":"warmup","count":2},{"repMin":8,"repMax":10,"rir":"2","restSeconds":120,"count":3}]}
        """;
        var document = ProgramDocumentFixture.Program($$"""{"weeks":[1,2,3],"name":"A","repeatGroup":"a","exercises":[{{exercise}}]}""");
        var refused = await h.Documents().Create(document, Guid.NewGuid(), default);

        Assert.Null(refused.Created);
        // One finding for the day that was sent, not one per week it stands for.
        var finding = Assert.Single(refused.Refused!.Contradictions);
        Assert.Equal("$.program.days[0].exercises[0].sets[1]", finding.Path);
        Assert.Empty(await h.Programs.List(default));

        var again = await h.Documents().Check(document, default);
        Assert.Equal(finding.Key, Assert.Single(again.Contradictions).Key);
        var kept = ProgramDocumentFixture.With(document, "keepAsWritten", new JsonArray(finding.Key));
        Assert.Equal(3, (await Created(h, kept)).Weeks);
        // A key belongs to the exercise the user looked at, not to its place in the document.
        var changed = await h.Documents().Check(kept.Replace("go to failure", "train to failure"), default);
        Assert.Single(changed.Contradictions);
    }

    [Fact]
    public async Task Unstated_values_stay_unstated_and_are_noted()
    {
        await using var h = await Ready();
        var document = ProgramDocumentFixture.OneDay("""{"sourceName":"Bench press","sets":[{"repsText":"AMRAP"}]}""");
        var view = await h.Documents().Check(document, default);
        Assert.True(view.Ready, Json.Write(view));
        Assert.Contains(view.Notes, note => note.Contains("no effort target"));
        Assert.Contains(view.Notes, note => note.Contains("no rest"));
        var set = Assert.Single((await Created(h, document)).Workouts[0].Exercises[0].Sets);
        Assert.Null(set.RepMin);
        Assert.Null(set.TargetRpe);
        Assert.Null(set.RestSeconds);
        Assert.Equal("AMRAP", set.RepsText);
    }

    private static async Task Refused(string document, string path, string expected)
    {
        await using var h = await Ready();
        var result = await h.Documents().Create(document, Guid.NewGuid(), default);
        Assert.Null(result.Created);
        var error = result.Refused!.Errors.FirstOrDefault(item => item.Path == path);
        Assert.True(error is not null, $"No error at {path}: {Json.Write(result.Refused)}");
        Assert.Contains(expected, error!.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Empty(await h.Programs.List(default));
        Assert.Empty(await h.Db.Receipts.ToListAsync());
    }

    [Fact]
    public async Task Multi_week_programs_require_repeat_group_on_every_training_day_with_week_and_weeks()
    {
        await using var h = await Ready();
        const string ex = """{"sourceName":"Bench press","sets":[{"repMin":6,"repMax":8}]}""";
        var byWeek = new List<string>();
        for (var week = 1; week <= 6; week++)
            byWeek.Add(week % 2 == 1
                ? $$"""{"week":{{week}},"name":"Push","exercises":[{{ex}}]}"""
                : $$"""{"week":{{week}},"name":"Upper","exercises":[{{ex}}]}""");
        byWeek.Add("""{"week":1,"name":"Rest","isRestDay":true,"exercises":[]}""");

        var refusedWeek = await h.Documents().Check(ProgramDocumentFixture.Program(string.Join(",", byWeek)), default);
        Assert.False(refusedWeek.Ready);
        Assert.Equal(
            Enumerable.Range(0, 6).Select(i => $"$.program.days[{i}].repeatGroup"),
            refusedWeek.Errors.Select(e => e.Path));
        Assert.Contains("Say which training day Push is.", refusedWeek.Errors[0].Message);

        var byWeeks = string.Join(",",
            $$"""{"weeks":[1,3,5],"name":"Push","exercises":[{{ex}}]}""",
            $$"""{"weeks":[2,4,6],"name":"Upper","exercises":[{{ex}}]}""",
            """{"weeks":[1,2,3,4,5,6],"name":"Rest","isRestDay":true,"exercises":[]}""");
        var refusedWeeks = await h.Documents().Check(ProgramDocumentFixture.Program(byWeeks), default);
        Assert.False(refusedWeeks.Ready);
        Assert.Equal(["$.program.days[0].repeatGroup", "$.program.days[1].repeatGroup"], refusedWeeks.Errors.Select(e => e.Path));

        var labelled = string.Join(",",
            $$"""{"weeks":[1,3,5],"name":"Push","repeatGroup":"push","exercises":[{{ex}}]}""",
            $$"""{"weeks":[2,4,6],"name":"Upper","repeatGroup":"upper","exercises":[{{ex}}]}""",
            """{"weeks":[1,2,3,4,5,6],"name":"Rest","isRestDay":true,"exercises":[]}""");
        var created = await Created(h, ProgramDocumentFixture.Program(labelled));
        Assert.Equal(6, created.Weeks);

        var oneWeek = await Created(h, ProgramDocumentFixture.Program($$"""{"week":1,"name":"Push","exercises":[{{ex}}]}"""));
        Assert.Equal(1, oneWeek.Weeks);
    }

    [Fact]
    public async Task Duplicate_movement_on_a_multi_week_day_requires_repeat_role_on_each_row()
    {
        await using var h = await Ready();
        const string bench = """{"sourceName":"Bench press","sets":[{"repMin":6,"repMax":8}]}""";
        var missing = ProgramDocumentFixture.Program(
            $$"""{"weeks":[1,2],"name":"Push","repeatGroup":"push","exercises":[{{bench}},{{bench}}]}""");
        var refused = await h.Documents().Check(missing, default);
        Assert.False(refused.Ready);
        Assert.Equal(
            ["$.program.days[0].exercises[0].repeatRole", "$.program.days[0].exercises[1].repeatRole"],
            refused.Errors.Select(e => e.Path));
        Assert.Contains("Bench press is on this day more than once.", refused.Errors[0].Message);

        var ok = ProgramDocumentFixture.Program(
            """{"weeks":[1,2],"name":"Push","repeatGroup":"push","exercises":[{"sourceName":"Bench press","repeatRole":"bench-top-set","sets":[{"repMin":6,"repMax":8}]},{"sourceName":"Bench press","repeatRole":"bench-back-off","sets":[{"repMin":8,"repMax":10}]}]}""");
        var created = await Created(h, ok);
        Assert.Equal(2, created.Weeks);
    }
}
