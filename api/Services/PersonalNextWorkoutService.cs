using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed record PersonalPrescription(int? RepMin, int? RepMax, string? RepsText, double? TargetRpe, string? Rir, string? LoadText);

/// A planned set, with the working prescription from Start and optional warm-up guidance.

public sealed record PersonalPlannedSet(int Position, bool Warmup, int? WorkingSet, string ResistanceMode,
    PersonalPrescription? Prescription, double? SuggestedLoadKg, double? SuggestedSystemLoadKg, int? SuggestedReps,
    string? SuggestedRir, double? SuggestedRpe, string? Reason, string? LoadUnknownReason, int? WarmupTargetPercent);

public sealed record PersonalPlannedExercise(Guid TemplateExerciseId, Guid? ExerciseId, string Name, string LoadModel,
    int? RestSeconds, string? Note, string? SupersetGroup, List<PersonalPlannedSet> Sets);

public sealed record PersonalNextProgram(Guid Id, string Name, int Weeks, int? CurrentWeek, string LifecycleStatus, DateTime? CompletedAt);

public sealed record PersonalActiveWorkout(Guid Id, string Name, DateTime StartedAt, Guid? TemplateId);

public sealed record PersonalNextWorkoutPlan(Guid TemplateId, string Name, string Focus, int Week, int Position,
    List<PersonalPlannedExercise> Exercises);

/// Status: ready, workout_in_progress, nothing_pending, or no_active_slot.
public sealed record PersonalNextWorkout(string Status, string Message, string Unit, string? Source,
    PersonalNextProgram? Program, PersonalActiveWorkout? ActiveWorkout, PersonalNextWorkoutPlan? Workout);

/// The next-workout read of the personal API and Ask AI: the same next day the app's launch view names, planned
/// by the start preview's own pass (`WorkoutService.PlannedPreview`), so an agent sees
/// the working loads, reps and effort Start would pre-fill alongside warm-up guidance.
public sealed class PersonalNextWorkoutService(AppDb db, ProgramService programs, WorkoutService workouts)
{
    public async Task<PersonalNextWorkout> Get(CancellationToken ct)
    {
        var unit = await db.Users.AsNoTracking().Where(user => user.Id == db.CurrentUser).Select(user => user.Unit).SingleAsync(ct);
        var (program, next) = await programs.Launch(ct);
        string? source = program is null ? null : "program";
        if (program is null)
        {
            next = await ProgramService.StandaloneNext(db, ct);
            if (next is not null)
                source = await db.Templates.AsNoTracking().AnyAsync(day => day.Id == next.Id && day.Active, ct)
                    ? "standalone" : "library";
        }
        var active = await db.Workouts.AsNoTracking().Where(workout => workout.Active)
            .Select(workout => new PersonalActiveWorkout(workout.Id, workout.Name, workout.StartedAt, workout.TemplateId))
            .FirstOrDefaultAsync(ct);
        var programView = program is null ? null : new PersonalNextProgram(program.Id, program.Name, program.Weeks,
            program.Progress?.CurrentWeek, program.LifecycleStatus, program.CompletedAt);
        PersonalNextWorkoutPlan? plan = null;
        if (next is not null)
        {
            var template = await db.Templates.AsNoTracking().SingleAsync(day => day.Id == next.Id, ct);
            var planned = await workouts.PlannedPreview(next.Id, ct);
            plan = new PersonalNextWorkoutPlan(template.Id, template.Name, template.Focus, template.Week, template.Position,
                planned.Select(Exercise).ToList());
        }
        var (status, message) = (active, plan, program) switch
        {
            ({ } open, _, _) => ("workout_in_progress", $"“{open.Name}” is in progress. The plan below is the next pending day."),
            (null, { }, _) => ("ready", "This is the next workout with suggested working and warm-up loads."),
            (null, null, { }) => ("nothing_pending", program.CompletedAt is not null || program.LifecycleStatus == ProgramLifecycle.Completed
                ? "The active program is finished. Restart it or choose another in the app."
                : "No training day is pending in the active program's current week."),
            _ => ("no_active_slot", "No program or workout is active, and there is no saved workout to suggest.")
        };
        return new PersonalNextWorkout(status, message, unit, source, programView, active, plan);
    }

    private static PersonalPlannedExercise Exercise(PlannedPreviewExercise row)
    {
        List<SetPrescription> prescription;
        try { prescription = Json.Read<List<SetPrescription>>(row.Exercise.PrescriptionJson); }
        catch (Exception exception) when (exception is DomainException or System.Text.Json.JsonException) { prescription = []; }
        var exercise = row.Exercise;
        var working = row.Sets.FirstOrDefault(set => !set.Warmup);
        var warmupCount = row.Sets.Count(set => set.Warmup);
        var warmupOrdinal = 0;
        return new PersonalPlannedExercise(exercise.SourceTemplateExerciseId!.Value, exercise.ExerciseId, exercise.NameSnapshot,
            exercise.LoadModel, exercise.RestSeconds, string.IsNullOrWhiteSpace(exercise.Note) ? null : exercise.Note,
            string.IsNullOrWhiteSpace(exercise.SequenceGroup) ? null : exercise.SequenceGroup,
            row.Sets.Select(set => Set(set, exercise.LoadModel, set.Position < prescription.Count ? prescription[set.Position] : null,
                set.Warmup ? WarmupTarget(set, working, row.ExternalLoadOptions, ++warmupOrdinal, warmupCount) : null)).ToList());
    }

    private static (double Load, int Percent)? WarmupTarget(CompletedSet set, CompletedSet? working, LoadOptions? options,
        int ordinal, int count)
    {
        if (options is null || set.WeightKg is not null ||
            working is not { ResistanceMode: ResistanceModes.External, WeightKg: double weight } || weight <= 0)
            return null;

        // Stretch the ramp across the prescribed sets. A single warm-up uses the middle step.
        var percent = count == 1 ? 60 : (int)Math.Round(40 + 40.0 * (ordinal - 1) / (count - 1));
        var load = options.AtMost(weight * percent / 100);
        // A zero or a stack minimum at the working weight cannot serve as a lighter loaded set.
        return load > 0 && load < weight ? (load, percent) : null;
    }

    private static PersonalPlannedSet Set(CompletedSet set, string loadModel, SetPrescription? plan,
        (double Load, int Percent)? ramp)
    {
        SetProgressionSuggestion? suggestion = null;
        if (!string.IsNullOrWhiteSpace(set.SuggestionJson))
            try { suggestion = Json.Read<SetProgressionSuggestion>(set.SuggestionJson); }
            catch (Exception exception) when (exception is DomainException or System.Text.Json.JsonException) { }
        var known = set.WeightKg is not null || set.SystemLoadKg is not null || ramp is not null;
        var unknownReason = known ? null
            : set.Warmup ? "No lighter external load could be suggested from the first working set and available equipment."
            : loadModel is LoadModels.RepsOnly or LoadModels.BodyweightContextOnly ? "This movement is tracked by reps only and has no load."
            : suggestion is null ? "Timed set with no earlier load to repeat."
            : suggestion.Reason;
        return new PersonalPlannedSet(set.Position, set.Warmup, set.WorkingSetOrdinal,
            ramp is null ? set.ResistanceMode : ResistanceModes.External,
            plan is null ? null : new PersonalPrescription(plan.RepMin, plan.RepMax, plan.RepsText, plan.TargetRpe, plan.Rir, plan.LoadText),
            set.WeightKg ?? ramp?.Load, set.SystemLoadKg, set.Reps, set.Rir, set.Rpe,
            ramp is null ? suggestion?.Reason : "Warm-up target based on the first working load and available load increments.",
            unknownReason, ramp?.Percent);
    }
}
