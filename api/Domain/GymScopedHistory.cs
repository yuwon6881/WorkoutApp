namespace Workout.Api.Domain;

/// A machine's or cable stack's number means something only on that machine: the same pin on
/// another gym's leg press or pulley is a different load. Progression for these reads history
/// from the workout's own gym. Free weights and bodyweight weigh the same everywhere.
public static class GymScopedHistory
{
    private static readonly HashSet<string> Scoped = new(StringComparer.OrdinalIgnoreCase)
    {
        "Machine", "Smith Machine", "Plate-Loaded Machine", "Cable"
    };

    public static bool Applies(string? equipment) => Scoped.Contains((equipment ?? "").Trim());

    /// Words that name a machine or cable stack in an exercise never linked to the library, which
    /// has no equipment of its own. Deliberately narrow: a free-weight name that matches none stays
    /// shared across gyms, as it was before.
    private static readonly string[] MachineWords =
        ["machine", "smith", "cable", "pulley", "pec deck", "leg press", "hack squat", "pulldown", "pull down", "leg extension", "selectorized"];

    public static bool AppliesToName(string? name)
    {
        var text = " " + System.Text.RegularExpressions.Regex.Replace((name ?? "").ToLowerInvariant(), "[^a-z]+", " ") + " ";
        return MachineWords.Any(word => text.Contains(" " + word, StringComparison.Ordinal));
    }
}
