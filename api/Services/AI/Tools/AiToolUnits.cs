using Workout.Api.Domain;

namespace Workout.Api.Services.AI.Tools;

/// Canonical kilograms shown to the model in the account's display unit. Unknown stays unknown.
internal static class AiToolUnits
{
    public static double? Weight(double? weightKg, string unit)
    {
        if (weightKg is not { } kg) return null;
        return Math.Round(unit.Equals("lb", StringComparison.OrdinalIgnoreCase) ? kg * UnitStepConversion.PoundsPerKg : kg,
            2, MidpointRounding.AwayFromZero);
    }
}
