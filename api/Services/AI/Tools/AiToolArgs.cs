using System.Globalization;
using System.Text.Json;

namespace Workout.Api.Services.AI.Tools;

// Typed, validated access to one call's arguments. Model-supplied arguments are untrusted: every
// accessor bounds its value and reports a correctable mistake as AiToolArgumentException.
public sealed class AiToolArgs
{
    private readonly JsonElement _root;

    private AiToolArgs(JsonElement root) => _root = root;

    public static AiToolArgs Empty { get; } = Parse("{}");

    public static AiToolArgs Parse(string? json)
    {
        try
        {
            using var document = JsonDocument.Parse(string.IsNullOrWhiteSpace(json) ? "{}" : json);
            return document.RootElement.ValueKind == JsonValueKind.Object
                ? new AiToolArgs(document.RootElement.Clone())
                : throw new AiToolArgumentException("Arguments must be a JSON object.");
        }
        catch (JsonException)
        {
            throw new AiToolArgumentException("Arguments were not valid JSON.");
        }
    }

    public string? OptionalString(string name, int maxLength = 200)
    {
        if (!TryGet(name, out var value)) return null;
        if (value.ValueKind != JsonValueKind.String) throw Invalid(name, "a string");
        var text = value.GetString()!.Trim();
        if (text.Length == 0) return null;
        return text.Length <= maxLength ? text : throw new AiToolArgumentException($"{name} must be at most {maxLength} characters.");
    }

    public string RequiredString(string name, int maxLength = 200) =>
        OptionalString(name, maxLength) ?? throw new AiToolArgumentException($"{name} is required.");

    /// A list of short texts without blanks or repeats; one text on its own is taken as a list of one.
    public IReadOnlyList<string> OptionalStrings(string name, int maxItems, int maxLength)
    {
        if (!TryGet(name, out var value)) return [];
        if (value.ValueKind == JsonValueKind.String) return OptionalString(name, maxLength) is { } only ? [only] : [];
        if (value.ValueKind != JsonValueKind.Array || value.EnumerateArray().Any(item => item.ValueKind != JsonValueKind.String))
            throw Invalid(name, "a list of strings");
        var items = value.EnumerateArray().Select(item => item.GetString()!.Trim()).Where(item => item.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (items.Count > maxItems) throw new AiToolArgumentException($"{name} takes at most {maxItems} items.");
        return items.All(item => item.Length <= maxLength) ? items
            : throw new AiToolArgumentException($"Each of {name} must be at most {maxLength} characters.");
    }

    public string? OptionalEnum(string name, IReadOnlyCollection<string> allowed)
    {
        var text = OptionalString(name, 64);
        if (text == null) return null;
        var match = allowed.FirstOrDefault(option => option.Equals(text, StringComparison.OrdinalIgnoreCase));
        return match ?? throw new AiToolArgumentException($"{name} must be one of: {string.Join(", ", allowed)}.");
    }

    public int? OptionalInt(string name, int min, int max)
    {
        if (!TryGet(name, out var value)) return null;
        if (value.ValueKind != JsonValueKind.Number || !value.TryGetInt32(out var number)) throw Invalid(name, "a whole number");
        return number >= min && number <= max
            ? number
            : throw new AiToolArgumentException($"{name} must be between {min} and {max}.");
    }

    public DateOnly? OptionalDate(string name)
    {
        var text = OptionalString(name, 10);
        if (text == null) return null;
        return DateOnly.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)
            ? date
            : throw new AiToolArgumentException($"{name} must be a date in yyyy-MM-dd form.");
    }

    public string CanonicalJson() => JsonSerializer.Serialize(_root);

    private bool TryGet(string name, out JsonElement value)
    {
        if (_root.TryGetProperty(name, out value) && value.ValueKind != JsonValueKind.Null) return true;
        value = default;
        return false;
    }

    private static AiToolArgumentException Invalid(string name, string expected) =>
        new($"{name} must be {expected}.");
}
