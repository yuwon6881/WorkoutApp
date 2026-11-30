using System.Text.Json;
using Workout.Api.Services;

namespace Workout.Api.Domain;

public class DomainException(string message, int status = 400) : Exception(message)
{
    public int Status { get; } = status;
}

/// One prescribed set. Rep ranges and per-set differences are preserved exactly as written,
/// so a program that asks for 8-10 on set one and 12 on set three stays that way.
public record SetPrescription(
    int? RepMin, int? RepMax, double? TargetRpe, int? RestSeconds, string? Tempo, string? LoadText, string? Notes,
    string? RepsText = null, string? RestText = null, string? Rir = null,
    bool Warmup = false, string RepsSource = "extracted", string RpeSource = "extracted", string RestSource = "extracted",
    string ResistanceMode = ResistanceModes.External, int? SourcePage = null);

public static class Validation
{
    public const int MaxSubstitutions = 6;
    public const int MinPrescriptionSets = 1;
    public static void Require(bool condition, string message, int status = 400)
    { if (!condition) throw new DomainException(message, status); }
    public static void Number(double number, double min, double max, string name) => Require(double.IsFinite(number) && number >= min && number <= max, $"{name} must be between {min} and {max}.");
    public static void Text(string? value, int max, string name) => Require(value == null || value.Length <= max, $"{name} must be {max} characters or fewer.");

    /// RPE is rated 6-10 in half-point steps. Anything finer is a data-entry error, not precision.
    public static void Rpe(double value, string name = "RPE")
    {
        Number(value, 6, 10, name);
        Require(Math.Abs(value * 2 - Math.Round(value * 2)) < 1e-9, $"{name} must use whole or half points.");
    }

    public static void Unit(string unit) => Require(WeightUnits.IsKnown(unit), "Choose kilograms or pounds.");
    public static void Theme(string theme) => Require(theme is "dark" or "light", "Choose the dark or light theme.");
    public static void RestSeconds(int seconds) => Require(seconds is >= 0 and <= 600, "Rest must be between 0 and 600 seconds.");
    public static void ExerciseRestSeconds(int? seconds)
    {
        if (seconds is { } rest) Require(rest is >= 0 and <= 3600, "Rest must be between 0 and 3600 seconds.");
    }

    public static void Name(string? value, string what, int max = 120)
    {
        Require(!string.IsNullOrWhiteSpace(value), $"{what} is required.");
        Require(value!.Trim().Length <= max, $"{what} must be {max} characters or fewer.");
    }

    /// A logged set: null weight stays unknown, zero is a real bodyweight set. Reps and RPE
    /// may be blank while the set is being typed; a completed set needs reps, while missing RPE
    /// remains a valid recorded exposure that deliberately pauses progression.
    public static void LoggedSet(double? weightKg, int? reps, double? rpe, bool done, bool warmup = false, int? durationSeconds = null)
    {
        if (weightKg is { } weight) Number(weight, 0, 1000, "Weight");
        if (reps is { } count) Require(count is > 0 and <= 1000, "Reps must be between 1 and 1000.");
        if (durationSeconds is { } seconds) Require(seconds is > 0 and <= MaxSetSeconds, "A timed set must last between 1 second and 2 hours.");
        if (rpe is { } effort) Rpe(effort);
        if (done) Require(reps != null || durationSeconds != null, "A completed set needs its reps or time.");
    }

    public const int MaxSetSeconds = 7200;

    public static List<SetPrescription> Prescriptions(string json)
    {
        Require(json.Length <= 8000, "This exercise has too much prescription detail.");
        List<SetPrescription>? sets;
        try { sets = Json.Read<List<SetPrescription>>(json); }
        catch (JsonException) { throw new DomainException("Set prescriptions must be valid JSON."); }
        Prescriptions(sets);
        return sets;
    }

    public static void Prescriptions(List<SetPrescription>? sets, bool requireWorkingRpe = false, bool timed = false)
    {
        Require(sets is { Count: >= MinPrescriptionSets }, "Each exercise needs at least one set.");
        Require(sets!.Count <= 24, "An exercise can have at most 24 sets.");
        var workingStarted = false;
        var maxTarget = timed ? MaxSetSeconds : 1000;
        foreach (var set in sets)
        {
            Require(set is not null, "A set is missing its details.");
            // A program may leave reps unstated ("AMRAP", a blank cell); then both bounds are empty.
            Require(set!.RepMin is null == set.RepMax is null, "Give both rep bounds or leave both empty.");
            if (set.RepMin is { } repMin && set.RepMax is { } repMax)
            {
                Require(repMin > 0 && repMin <= maxTarget && repMax > 0 && repMax <= maxTarget,
                    timed ? $"Duration targets must be between 1 and {MaxSetSeconds} seconds." : "Reps must be between 1 and 1000.");
                Require(repMin <= repMax, "The lowest rep target cannot exceed the highest.");
            }
            if (set.TargetRpe is { } target)
            {
                Number(target, 6, 10, "Target RPE");
                Require(Math.Abs(target * 2 - Math.Round(target * 2)) < 1e-9, "Target RPE must use whole or half points.");
            }
            // Reps in reserve is the same effort stated the other way, so a set that gives it needs no RPE as well.
            else Require(timed || !requireWorkingRpe || set.Warmup || !string.IsNullOrWhiteSpace(set.Rir), "Working sets need a target RPE between 6 and 10, or reps in reserve.");
            if (set.RestSeconds is { } rest) Require(rest is >= 0 and <= 3600, "Rest must be between 0 and 3600 seconds.");
            Require(set.SourcePage is null || set.SourcePage.Value is > 0 and <= ProgramLimits.MaxSourcePage, "Set source page is invalid.");
            if (!set.Warmup) workingStarted = true;
            else Require(!workingStarted, "Warm-up sets must come before working sets.");
            Text(set.Tempo, 24, "Tempo"); Text(set.LoadText, 60, "Load"); Text(set.Notes, 400, "Set notes");
            Text(set.RepsText, 40, "Verbatim reps"); Text(set.RestText, 24, "Verbatim rest");
            Text(set.Rir, 16, "RIR");
            Require(ResistanceModes.All.Contains(set.ResistanceMode), "Unknown resistance mode.");
            foreach (var source in new[] { set.RepsSource, set.RpeSource, set.RestSource })
                Require(source is "extracted" or "inferred" or "userEdited", "Unknown provenance label.");
        }
    }

    public static void Substitutions(List<string>? substitutions)
    {
        Require(substitutions is null || substitutions.Count <= MaxSubstitutions, $"An exercise can have at most {MaxSubstitutions} substitutions.");
        foreach (var substitution in substitutions ?? []) Name(substitution, "Substitution", 160);
    }
}
