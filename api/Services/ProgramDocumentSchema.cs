using System.Text.Json;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// The fields a program document may hold and the JSON type of each, checked before anything is read from it so
/// that every misspelt, missing or mistyped field is reported at once, at its own place.
internal static class ProgramDocumentSchema
{
    private enum Kind { Text, Whole, Number, Flag, Id, Texts, Wholes, Links, Items }

    private sealed record Shape(string Name, Dictionary<string, Kind> Fields, string[] Required, string? Item = null, Shape? ItemShape = null);

    /// Accepted and left out: version 1 fields that carried nothing the program keeps, and an agent's own claims.
    private static readonly HashSet<string> Ignored = new(StringComparer.OrdinalIgnoreCase) { "key", "phaseWeek", "sourceReference", "verified", "checked" };

    /// Fields of the retired version 1 format, whose app review settled them. Each says what to do instead.
    private static readonly Dictionary<string, string> Retired = new(StringComparer.OrdinalIgnoreCase)
    {
        ["alternativeGroups"] = "A document holds one version of the program. Ask the user which version to follow, then send only its days.",
        ["uncertainty"] = "Ask the user about an unclear detail. If it stays unclear, say so in notes, starting with \"Check:\".",
        ["warmup"] = "Mark a warm-up set with \"type\": \"warmup\".",
        ["repeatUncertain"] = "Ask the user whether the days are the same training day, then give both days a repeatGroup."
    };

    private static readonly Shape Set = new("set", Fields(
        ("count", Kind.Whole), ("type", Kind.Text), ("repMin", Kind.Whole), ("repMax", Kind.Whole), ("targetRpe", Kind.Number), ("rir", Kind.Text),
        ("restSeconds", Kind.Whole), ("tempo", Kind.Text), ("loadText", Kind.Text), ("notes", Kind.Text), ("repsText", Kind.Text),
        ("restText", Kind.Text)), []);

    private static readonly Shape Exercise = new("exercise", Fields(
        ("sourceName", Kind.Text), ("exerciseId", Kind.Id), ("rememberLink", Kind.Flag), ("notes", Kind.Text), ("repeatRole", Kind.Text),
        ("sequenceGroup", Kind.Text), ("substitutions", Kind.Texts), ("restSeconds", Kind.Whole), ("demoUrl", Kind.Text), ("demoLinks", Kind.Links),
        ("sets", Kind.Items)), ["sourceName", "sets"], "sets", Set);

    private static readonly Shape Day = new("day", Fields(
        ("week", Kind.Whole), ("weeks", Kind.Wholes), ("name", Kind.Text), ("focus", Kind.Text), ("notes", Kind.Text), ("block", Kind.Text),
        ("phase", Kind.Text), ("isRestDay", Kind.Flag), ("repeatGroup", Kind.Text), ("exercises", Kind.Items)), ["name", "exercises"], "exercises", Exercise);

    private static readonly Shape Program = new("program", Fields(("name", Kind.Text), ("sourceWeekDays", Kind.Whole), ("days", Kind.Items)),
        ["name", "days"], "days", Day);

    public static List<ProgramDocumentError> Problems(JsonElement root)
    {
        var errors = new List<ProgramDocumentError>();
        foreach (var property in root.EnumerateObject())
        {
            if (property.Name.Equals("program", StringComparison.OrdinalIgnoreCase)) Inspect(property.Value, Program, "$.program", errors);
            else if (property.Name.Equals("keepAsWritten", StringComparison.OrdinalIgnoreCase)) Check(property.Value, Kind.Texts, "keepAsWritten", "$.keepAsWritten", errors);
            else if (!property.Name.Equals("version", StringComparison.OrdinalIgnoreCase) && !property.Name.Equals("requestId", StringComparison.OrdinalIgnoreCase)
                && !Ignored.Contains(property.Name)) errors.Add(new($"$.{property.Name}", Unsupported("document", property.Name)));
        }
        return errors.Take(ProgramDocumentLimits.MaxErrors).ToList();
    }

    private static void Inspect(JsonElement value, Shape shape, string path, List<ProgramDocumentError> errors)
    {
        if (errors.Count >= ProgramDocumentLimits.MaxErrors) return;
        if (value.ValueKind != JsonValueKind.Object) { errors.Add(new(path, $"Each {shape.Name} must be an object.")); return; }
        var present = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var property in value.EnumerateObject())
        {
            var at = $"{path}.{property.Name}";
            if (!shape.Fields.TryGetValue(property.Name, out var kind))
            {
                if (!Ignored.Contains(property.Name)) errors.Add(new(at, Unsupported(shape.Name, property.Name)));
                continue;
            }
            if (property.Value.ValueKind == JsonValueKind.Null) continue;
            present.Add(property.Name);
            if (!Check(property.Value, kind, property.Name, at, errors) || shape.ItemShape is null || !property.Name.Equals(shape.Item, StringComparison.OrdinalIgnoreCase)) continue;
            var index = 0;
            foreach (var item in property.Value.EnumerateArray()) Inspect(item, shape.ItemShape, $"{at}[{index++}]", errors);
        }
        errors.AddRange(shape.Required.Where(name => !present.Contains(name)).Select(name => new ProgramDocumentError($"{path}.{name}", $"Add the required {name} field.")));
        if (shape == Day && !present.Contains("week") && !present.Contains("weeks"))
            errors.Add(new($"{path}.week", "Say which week this day is in: week for one, or weeks for the same day in several."));
    }

    private static bool Check(JsonElement value, Kind kind, string field, string path, List<ProgramDocumentError> errors)
    {
        static bool Text(JsonElement item) => item.ValueKind == JsonValueKind.String;
        static bool Whole(JsonElement item) => item.ValueKind == JsonValueKind.Number && item.TryGetInt32(out _);
        var valid = kind switch
        {
            Kind.Text => Text(value),
            Kind.Whole => Whole(value),
            Kind.Number => value.ValueKind == JsonValueKind.Number,
            Kind.Flag => value.ValueKind is JsonValueKind.True or JsonValueKind.False,
            Kind.Id => Text(value) && value.TryGetGuid(out _),
            Kind.Texts => value.ValueKind == JsonValueKind.Array && value.EnumerateArray().All(Text),
            Kind.Wholes => value.ValueKind == JsonValueKind.Array && value.EnumerateArray().All(Whole),
            Kind.Links => value.ValueKind == JsonValueKind.Object && value.EnumerateObject().All(entry => Text(entry.Value)),
            _ => value.ValueKind == JsonValueKind.Array
        };
        if (!valid) errors.Add(new(path, Expected(kind, field)));
        return valid;
    }

    private static string Expected(Kind kind, string field) => kind switch
    {
        Kind.Text => $"{field} must be text, written in quotes.",
        Kind.Whole => $"{field} must be a whole number such as 8, written without quotes.",
        Kind.Number => $"{field} must be a number such as 8 or 8.5, not text.",
        Kind.Flag => $"{field} must be true or false, written without quotes.",
        Kind.Id => $"{field} must be an exerciseId from the exercise lookup.",
        Kind.Texts => $"{field} must be a list of text, like [\"Dumbbell press\"].",
        Kind.Wholes => $"{field} must be a list of whole numbers, like [1,2,3].",
        Kind.Links => $"{field} maps a name to a link, like {{\"Dumbbell press\":\"https://youtu.be/abc\"}}.",
        _ => $"{field} must be a list, like [ ... ]."
    };

    private static string Unsupported(string owner, string field)
        => Retired.TryGetValue(field, out var instead) ? instead : $"Remove the unsupported {owner} field: {field}.";

    private static Dictionary<string, Kind> Fields(params (string Name, Kind Kind)[] fields)
        => fields.ToDictionary(field => field.Name, field => field.Kind, StringComparer.OrdinalIgnoreCase);
}
