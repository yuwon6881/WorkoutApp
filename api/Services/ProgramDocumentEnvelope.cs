using System.Text;
using System.Text.Json;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// A document as it arrived: its content, the request ID it may carry, and one spelling of its content for telling a retry
/// from a different program.
internal sealed record ReceivedProgramDocument(ProgramDocument? Content, Guid? RequestId, string Canonical, List<ProgramDocumentError> Errors);

internal static class ProgramDocumentEnvelope
{
    public static ReceivedProgramDocument Read(string input)
    {
        Validation.Require(Encoding.UTF8.GetByteCount(input) <= ProgramDocumentLimits.MaxBytes, "Send a document no larger than 8 MiB.", 413);
        JsonDocument parsed;
        try { parsed = JsonDocument.Parse(input, new JsonDocumentOptions { MaxDepth = 64 }); }
        catch (JsonException error) { return Broken("$", ParseFailure(input, error)); }
        using (parsed)
        {
            var root = parsed.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return Broken("$", "Send a JSON object holding version and program.");
            var duplicates = new List<ProgramDocumentError>();
            FindDuplicates(root, "$", duplicates);
            if (duplicates.Count > 0) return new(null, null, "", duplicates);
            if (!root.TryGetProperty("version", out var version) || version.ValueKind != JsonValueKind.Number
                || !version.TryGetInt32(out var number) || number != ProgramDocumentLimits.Version)
                return Broken("$.version", $"Use program document version {ProgramDocumentLimits.Version}, described by the program guide, and set version to {ProgramDocumentLimits.Version}.");
            if (!root.TryGetProperty("program", out _)) return Broken("$.program", "Add a program object.");
            var requestId = RequestId(root, out var requestError);
            var errors = ProgramDocumentSchema.Problems(root);
            if (requestError is not null) errors.Add(requestError);
            if (errors.Count > 0) return new(null, requestId, "", errors);
            return new(root.Deserialize<ProgramDocument>(Json.Options)!, requestId, Canonical(root), []);
        }
    }

    private static ReceivedProgramDocument Broken(string path, string message) => new(null, null, "", [new(path, message)]);

    private static Guid? RequestId(JsonElement root, out ProgramDocumentError? error)
    {
        error = null;
        if (!root.TryGetProperty("requestId", out var value) || value.ValueKind == JsonValueKind.Null) return null;
        if (value.ValueKind == JsonValueKind.String && value.TryGetGuid(out var id) && id != Guid.Empty) return id;
        error = new("$.requestId", "requestId must be a new UUID for each program you create.");
        return null;
    }

    /// The content without its spacing and without the request ID, which one client sends here and another as a header.
    private static string Canonical(JsonElement root)
        => JsonSerializer.Serialize(root.EnumerateObject().Where(property => !property.NameEquals("requestId"))
            .ToDictionary(property => property.Name, property => property.Value));

    /// Says what is wrong with text that is not JSON, and where. The document's own content is never echoed.
    private static string ParseFailure(string input, JsonException error)
    {
        var text = input.TrimStart('\uFEFF', ' ', '\t', '\r', '\n');
        if (text.Length == 0) return "The document is empty.";
        if (text.StartsWith("```", StringComparison.Ordinal)) return "The document starts with a Markdown code fence. Send only the JSON.";
        if (text[0] != '{') return "The document does not start with {. Send only the JSON object, with no text around it.";
        var where = error.LineNumber is { } line ? $" near line {line + 1}, column {(error.BytePositionInLine ?? 0) + 1}" : "";
        return $"The document is not complete, valid JSON{where}. It may have been cut off.";
    }

    private static void FindDuplicates(JsonElement element, string path, List<ProgramDocumentError> errors)
    {
        if (errors.Count >= ProgramDocumentLimits.MaxErrors) return;
        if (element.ValueKind == JsonValueKind.Object)
        {
            var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var property in element.EnumerateObject())
            {
                if (!names.Add(property.Name)) errors.Add(new($"{path}.{property.Name}", "Remove the duplicate field."));
                FindDuplicates(property.Value, $"{path}.{property.Name}", errors);
            }
        }
        else if (element.ValueKind == JsonValueKind.Array)
        {
            var index = 0;
            foreach (var item in element.EnumerateArray()) FindDuplicates(item, $"{path}[{index++}]", errors);
        }
    }
}
