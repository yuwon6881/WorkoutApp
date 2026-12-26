using System.Text.Json.Nodes;
using Workout.Api.Services;

namespace Workout.Tests;

/// Builds version 2 program documents, the only way an agent describes a program.
internal static class ProgramDocumentFixture
{
    public const string BenchExercise = """
    {"sourceName":"Bench press","sets":[{"repMin":8,"repMax":10,"targetRpe":8,"restSeconds":120}]}
    """;

    public static string Program(string daysJson, string programName = "Hypertrophy block", string extra = "")
        => $$$"""{"version":2,"program":{"name":"{{{programName}}}"{{{extra}}},"days":[{{{daysJson}}}]}}""";

    public static string Day(int week, string exercises = BenchExercise, string name = "Day A", string extra = "", string? repeatGroup = null)
    {
        var group = repeatGroup ?? name;
        var groupJson = group.Length > 0 ? $",\"repeatGroup\":\"{group}\"" : "";
        return $$"""{"week":{{week}},"name":"{{name}}"{{groupJson}}{{extra}},"exercises":[{{exercises}}]}""";
    }

    /// One training day holding the given exercises, in a one-week program.
    public static string OneDay(string exercises = BenchExercise, string programName = "Hypertrophy block")
        => Program(Day(1, exercises), programName);

    /// The document with values at the root, such as keepAsWritten or requestId.
    public static string With(string document, string property, JsonNode value)
    {
        var root = JsonNode.Parse(document)!.AsObject();
        root[property] = value;
        return root.ToJsonString();
    }

    public static ProgramDocumentService Documents(this Harness h) => new(h.Db, h.Catalog, h.Programs);
}
