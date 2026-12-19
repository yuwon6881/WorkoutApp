using Workout.Api.Domain;

namespace Workout.Api.Services;

/// Checks one incoming load rule and returns what to store: the step, the sorted distinct weight
/// list as JSON. Every load is canonical kilograms.
public static class LoadRuleValidation
{
    public static (double? StepKg, string? LoadsJson) Normalize(double? stepKg, List<double>? loadsKg)
    {
        Validation.Require(stepKg is null || loadsKg is null, "Choose a fixed increment or available weights.");
        ValidateStep(stepKg);
        return (stepKg, loadsKg is null ? null : Json.Write(Weights(loadsKg)));
    }

    public static void ValidateStep(double? stepKg)
    {
        // Zero explicitly means progression by reps. Smaller positive steps disappear in weight entry.
        if (stepKg is { } step && step != 0) Validation.Number(step, 0.001, 50, "Weight increment (kg)");
    }

    public static List<double> Weights(List<double> values)
    {
        Validation.Require(values.Count is >= 2 and <= 200, "Enter between 2 and 200 available weights.");
        foreach (var weight in values) Validation.Number(weight, 0, 1000, "Available weight (kg)");
        var ordered = values.Order().ToList();
        var weights = new List<double>();
        foreach (var weight in ordered)
            if (weights.Count == 0 || weight - weights[^1] > 0.00051) weights.Add(weight);
        Validation.Require(weights.Count >= 2, "Enter at least two different available weights.");
        return weights;
    }
}
