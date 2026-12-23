using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// The guide, the published spec and the fields the server accepts are three descriptions of one format.
public sealed class ProgramReadingGuideTests
{
    private static readonly JsonElement Guide = JsonSerializer.SerializeToElement(ProgramReadingGuide.View, Json.Options);

    [Fact]
    public async Task The_guides_own_example_creates_a_program()
    {
        await using var h = await Harness.Create();
        await h.SignIn();
        await h.Seed(new SeedExercise("bench", "Bench press", "Chest", "Barbell", null), new SeedExercise("row", "Cable row", "Back", "Cable", null),
            new SeedExercise("face-pull", "Face pull", "Shoulders", "Cable", null));
        var example = ProgramDocumentFixture.With(Guide.GetProperty("example").GetRawText(), "requestId", Guid.NewGuid().ToString());
        var result = await h.Documents().Create(example, null, default);
        Assert.True(result.Created is not null, Json.Write(result.Refused));
        Assert.Equal((3, 3, 3, 9), (result.Created!.Program.Weeks, result.Created.Program.Workouts, result.Created.Program.RestDays, result.Created.Program.Exercises));
    }

    [Fact]
    public void The_spec_the_guide_and_the_server_name_the_same_fields()
    {
        using var stream = typeof(ProgramDocumentService).Assembly.GetManifestResourceStream("PersonalApi.openapi.json")!;
        var document = JsonNode.Parse(stream)!["components"]!["schemas"]!["ProgramDocument"]!;
        var program = document["properties"]!["program"]!;
        var day = program["properties"]!["days"]!["items"]!;
        var exercise = day["properties"]!["exercises"]!["items"]!;
        var set = exercise["properties"]!["sets"]!["items"]!;
        var instructions = Guide.GetProperty("instructions").GetString()!;
        foreach (var (schema, type) in new[] { (document, typeof(ProgramDocument)), (program, typeof(DocumentProgram)), (day, typeof(DocumentDay)),
            (exercise, typeof(DocumentExercise)), (set, typeof(DocumentSet)) })
        {
            var fields = type.GetProperties(BindingFlags.Public | BindingFlags.Instance).Select(property => JsonNamingPolicy.CamelCase.ConvertName(property.Name)).ToList();
            var published = schema["properties"]!.AsObject().Select(property => property.Key).Where(name => type != typeof(ProgramDocument) || name is not ("version" or "requestId"));
            Assert.Equal(fields.Order(), published.Order());
            Assert.All(fields, field => Assert.Contains(field, instructions, StringComparison.Ordinal));
        }
        // Every field at once: a null value is only refused when the field itself is unknown.
        var every = Nulls(typeof(DocumentSet));
        foreach (var (type, list) in new[] { (typeof(DocumentExercise), "sets"), (typeof(DocumentDay), "exercises"), (typeof(DocumentProgram), "days") })
        {
            var parent = Nulls(type);
            parent[list] = new JsonArray(every);
            every = parent;
        }
        var whole = new JsonObject { ["version"] = 2, ["keepAsWritten"] = null, ["program"] = every }.ToJsonString();
        Assert.DoesNotContain(ProgramDocumentEnvelope.Read(whole).Errors, error => error.Message.Contains("unsupported"));
    }

    private static JsonObject Nulls(Type type)
        => new(type.GetProperties().Select(property => KeyValuePair.Create<string, JsonNode?>(JsonNamingPolicy.CamelCase.ConvertName(property.Name), null)));

    [Fact]
    public void The_guide_lists_what_a_custom_exercise_accepts()
    {
        var custom = Guide.GetProperty("customExercise");
        Assert.Equal(MuscleRegions.All, custom.GetProperty("muscles").EnumerateArray().Select(value => value.GetString()));
        Assert.Equal(GymEquipment.CustomExerciseOptions, custom.GetProperty("equipment").EnumerateArray().Select(value => value.GetString()));
        Assert.True(Json.Write(ProgramReadingGuide.View).Length < 20_000);
    }
}
