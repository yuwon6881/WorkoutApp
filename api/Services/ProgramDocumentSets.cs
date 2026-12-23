using System.Globalization;
using System.Text.RegularExpressions;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// Turns one written set into the prescription the app stores, once for each identical set it stands for.
internal static class ProgramDocumentSets
{
    private static readonly Regex RirText = new(@"^\d{1,2}(?:\.\d+)?(?:\s*[-–]\s*\d{1,2}(?:\.\d+)?)?\+?$", RegexOptions.Compiled | RegexOptions.CultureInvariant);

    public static bool TryConvert(DocumentSet? set, string path, string? exerciseNotes, bool timed, ProgramDocumentErrors errors, out DraftSet converted)
    {
        converted = null!;
        if (set is null) { errors.Add(path, "Add the missing set object."); return false; }
        var valid = errors.Check(path + ".count", () => Validation.Require(set.Count is null or >= 1 and <= ProgramDocumentLimits.MaxSetsPerExercise,
            $"count must be between 1 and {ProgramDocumentLimits.MaxSetsPerExercise}."));
        valid &= errors.Check(path + ".rir", () => Validation.Require(set.Rir is null || IsRir(set.Rir),
            "Use a numeric RIR or range between 0 and 10, optionally followed by +."));
        string? named = null;
        valid &= errors.Check(path + ".type", () => named = ProgramDocumentSetTypes.Canonical(set.Type));
        if (!valid) return false;

        var type = ProgramDocumentSetTypes.Infer(named, named == ProgramDocumentSetTypes.Warmup, set.RepsText, set.Notes, exerciseNotes);
        var (targetRpe, rir, printedEffort) = PrintedEffort.Express(set.TargetRpe, set.Rir);
        // A rest given only as text ("1-2 MIN") still has to set the timer; seconds the document states win.
        var rest = set.RestSeconds ?? PrintedRest.Seconds(set.RestText);
        var notes = Notes(set.Notes, exerciseNotes, ProgramDocumentSetTypes.Technique(type), printedEffort);
        var draft = new DraftSet(set.RepMin, set.RepMax, targetRpe, rest, set.Tempo, set.LoadText, notes,
            Source(set.RepMin is not null || set.RepMax is not null), Source(targetRpe is not null), Source(rest is not null),
            set.RepsText, set.RestText, rir, type == ProgramDocumentSetTypes.Warmup);
        converted = draft;
        return errors.Check(path, () => Validation.Prescriptions([draft.ToPrescription()], timed: timed));
    }

    private static bool IsRir(string value) => RirText.IsMatch(value.Trim()) && Regex.Matches(value, @"\d+(?:\.\d+)?")
        .All(match => double.TryParse(match.Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var number) && number <= ProgramDocumentLimits.MaxRir);

    /// A supplied value is marked inferred because nothing has compared it with the original document.
    private static string Source(bool supplied) => supplied ? "inferred" : "extracted";

    private static string? Notes(string? written, string? exerciseNotes, string? technique, string? printedEffort)
    {
        // A set note that only repeats the exercise note says nothing new; the exercise already shows it once.
        var own = !string.IsNullOrWhiteSpace(written) && string.Equals(written.Trim(), exerciseNotes?.Trim(), StringComparison.OrdinalIgnoreCase) ? null : written;
        var notes = technique is null || NamesTechnique(own, technique) || SetTechniques.Of(own) is not null ? own
            : string.IsNullOrWhiteSpace(own) ? technique : $"{own} — {technique}";
        return printedEffort is null ? notes : string.IsNullOrWhiteSpace(notes) ? printedEffort : $"{notes.Trim()} {printedEffort}";
    }

    /// A note that already reads "Two Drop Sets" or "Myo-reps" does not need the type spelled out after it.
    private static bool NamesTechnique(string? note, string technique)
    {
        static string Letters(string text) => new([.. text.Where(char.IsLetter).Select(char.ToLowerInvariant)]);
        return !string.IsNullOrWhiteSpace(note) && Letters(note).Contains(Letters(technique), StringComparison.Ordinal);
    }
}
