using Workout.Api.Domain;

namespace Workout.Api.Services.AI.Tools;

/// The words tools use for one set's target, effort and suggestion, kept in one place so a set reads the same in the
/// workout in progress, a finished workout, the next plan and an exercise's history.
internal static class AiSetText
{
    public static List<SetPrescription> Prescriptions(string? json)
        => string.IsNullOrWhiteSpace(json) ? [] : Json.Read<List<SetPrescription>>(json);

    public static SetProgressionSuggestion? Suggestion(string? json)
        => string.IsNullOrWhiteSpace(json) ? null : Json.Read<SetProgressionSuggestion>(json);

    public static string? Target(SetPrescription? set, bool timed, bool trackRir)
        => set is null ? null : Target(set.RepMin, set.RepMax, set.RepsText, set.Rir, set.TargetRpe, timed, trackRir);

    public static string? Target(int? repMin, int? repMax, string? repsText, string? rir, double? rpe, bool timed, bool trackRir)
    {
        if (timed) return repMin is not { } seconds ? null
            : repMax is { } upper && upper != seconds ? $"{seconds}-{upper} seconds" : $"{seconds} seconds";
        var reps = Progression.HasOpenReps(repsText) ? "as many reps as possible"
            : repMin is not { } min ? null
            : repMax is { } max && max != min ? $"{min}-{max} reps" : $"{min} reps";
        var reserve = !trackRir ? null
            : !string.IsNullOrWhiteSpace(rir) ? $"{rir} RIR"
            : rpe is { } effort ? $"RPE {effort:0.#}" : null;
        return (reps, reserve) switch
        {
            (null, null) => null,
            (null, _) => reserve,
            (_, null) => reps,
            _ => $"{reps} at {reserve}"
        };
    }

    /// Reps in reserve as logged, or worked out from the RPE of a set that only has that.
    public static string? Reserve(string? rir, double? rpe, bool trackRir)
        => !trackRir ? null : rir ?? (rpe is { } effort ? $"{Math.Max(0, 10 - effort):0.#}" : null);
}
