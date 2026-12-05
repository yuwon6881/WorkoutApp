using System.Runtime.CompilerServices;
using System.Text.Json;
using Workout.Api.Domain;
using Workout.Api.Services;
using Xunit;

namespace Workout.Tests;

/// The program editor (`web/src/lib/setChangeFit.ts`) and the finish review (`PrescriptionDelta`)
/// decide alike whether a set change lines up with another occurrence's sets.
public sealed class SetChangeFitParityTests
{
    public static IEnumerable<object[]> Cases()
    {
        using var document = JsonDocument.Parse(File.ReadAllText(FixturePath()));
        foreach (var item in document.RootElement.GetProperty("cases").EnumerateArray())
            yield return [item.GetProperty("name").GetString()!, item.GetRawText()];
    }

    [Theory]
    [MemberData(nameof(Cases))]
    public void Matches_the_shared_fixture(string name, string json)
    {
        using var item = JsonDocument.Parse(json);
        List<SetPrescription> Sets(string key) => item.RootElement.GetProperty(key).EnumerateArray().Select(Set).ToList();
        var delta = PrescriptionDelta.Between(Sets("sourceBefore"), Sets("sourceAfter"), planned: true);
        Assert.True(delta.Changed, name);
        Assert.Equal(item.RootElement.GetProperty("fits").GetBoolean(), delta.Fits(Sets("sourceBefore"), Sets("target")));
    }

    private static SetPrescription Set(JsonElement set) => new(
        set.TryGetProperty("repMin", out var reps) ? reps.GetInt32() : null, null, null, null, null, null,
        set.TryGetProperty("notes", out var notes) ? notes.GetString() : null,
        Warmup: set.TryGetProperty("warmup", out var warm) && warm.GetBoolean());

    private static string FixturePath([CallerFilePath] string source = "")
        => Path.Combine(Path.GetDirectoryName(source)!, "fixtures", "set-change-fit.cases.json");
}
