using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed class GoogleHealthWorkoutSummaryService(AppDb db)
{
    public async Task<string> BuildSummaryNotesAsync(Guid sessionId, CancellationToken ct)
    {
        var session = await db.Workouts.AsNoTracking().SingleOrDefaultAsync(w => w.Id == sessionId, ct);
        var unit = session is null
            ? WeightUnits.Kg
            : await db.Users.AsNoTracking().Where(u => u.Id == session.UserId).Select(u => u.Unit).SingleOrDefaultAsync(ct) ?? WeightUnits.Kg;
        var exercises = await db.SessionExercises.AsNoTracking()
            .Where(e => e.SessionId == sessionId)
            .OrderBy(e => e.Position)
            .ToListAsync(ct);

        var exerciseIds = exercises.Select(e => e.Id).ToList();
        var sets = await db.Sets.AsNoTracking()
            .Where(s => exerciseIds.Contains(s.SessionExerciseId) && s.Done)
            .OrderBy(s => s.Position)
            .ToListAsync(ct);

        var (externalVolume, systemVolume) = WorkoutAccounting.Volume(exercises, sets);
        var lines = new List<string>();
        int completedSetCount = 0;

        foreach (var exercise in exercises)
        {
            var exerciseSets = sets.Where(set => set.SessionExerciseId == exercise.Id).ToList();
            if (exerciseSets.Count == 0) continue;

            var setSummaries = new List<string>();
            foreach (var set in exerciseSets)
            {
                completedSetCount++;
                var shownWeight = FormatWeight(set.WeightKg, unit);
                if (shownWeight is not null && set.Reps.HasValue)
                    setSummaries.Add($"{shownWeight}{unit} x {set.Reps.Value}");
                else if (set.Reps.HasValue)
                    setSummaries.Add($"{set.Reps.Value} reps");
                else if (set.DurationSeconds is { } seconds)
                    setSummaries.Add(shownWeight is not null ? $"{shownWeight}{unit} for {seconds}s" : $"{seconds}s");
                else
                    setSummaries.Add("1 set");
            }

            var name = string.IsNullOrWhiteSpace(exercise.NameSnapshot) ? "Exercise" : exercise.NameSnapshot;
            lines.Add($"{name}: {exerciseSets.Count} sets ({string.Join(", ", setSummaries)})");
        }

        if (completedSetCount > 0)
        {
            var parts = new List<string>();
            if (externalVolume is { } ext)
                parts.Add($"Total Volume: {ConvertVolume(ext, unit):N0} {unit}");
            if (systemVolume is { } sys)
                parts.Add($"Bodyweight Volume: {ConvertVolume(sys, unit):N0} {unit}");
            parts.Add($"{completedSetCount} completed sets");
            lines.Add(string.Join(" | ", parts));
        }

        if (session != null && !string.IsNullOrWhiteSpace(session.Note))
        {
            lines.Add($"Note: {session.Note.Trim()}");
        }

        return string.Join("\n", lines);
    }

    private static double ConvertVolume(double kg, string unit)
        => unit == WeightUnits.Lb ? kg * UnitStepConversion.PoundsPerKg : kg;

    private static string? FormatWeight(double? weightKg, string unit)
    {
        if (weightKg is not { } kg) return null;
        var converted = unit == WeightUnits.Lb ? kg * UnitStepConversion.PoundsPerKg : kg;
        return Math.Round(converted, 2, MidpointRounding.AwayFromZero).ToString("0.##", CultureInfo.InvariantCulture);
    }
}
