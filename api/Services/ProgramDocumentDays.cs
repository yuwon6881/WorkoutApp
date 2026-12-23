using Workout.Api.Domain;

namespace Workout.Api.Services;

/// One written day, before it is repeated for each week it stands for.
internal sealed record ConvertedDay(DocumentDay Source, DraftWorkout Draft, List<int> Weeks, string Path, List<ConvertedExercise> Exercises)
{
    public string WeekPath => Path + (Source.Weeks is null ? ".week" : ".weeks");
}

internal static class ProgramDocumentDays
{
    public static List<ConvertedDay> Convert(DocumentProgram program, ExerciseNameResolver names, ProgramDocumentErrors errors, List<UnresolvedPlace> unresolved)
    {
        errors.Check("$.program.name", () => Validation.Name(program.Name, "Program name"));
        errors.Check("$.program.sourceWeekDays", () => Validation.Require(program.SourceWeekDays is null or >= 1 and <= ProgramDocumentLimits.MaxCycleDays,
            $"sourceWeekDays must be between 1 and {ProgramDocumentLimits.MaxCycleDays}."));
        if (!errors.Check("$.program.days", () => Validation.Require(program.Days.Count is > 0 and <= ProgramDocumentLimits.MaxDays,
            $"A program needs between 1 and {ProgramDocumentLimits.MaxDays} days."))) return [];
        var days = program.Days.Select((day, index) => Convert(day, $"$.program.days[{index}]", names, errors, unresolved)).OfType<ConvertedDay>().ToList();
        // Counted before any day is repeated, so a short document cannot ask for an enormous program.
        errors.Check("$.program.days", () => Validation.Require(days.Sum(day => day.Weeks.Count) <= ProgramDocumentLimits.MaxDays,
            $"A program can hold at most {ProgramDocumentLimits.MaxDays} days, counting each week a day repeats in."));
        return days;
    }

    private static ConvertedDay? Convert(DocumentDay? day, string path, ExerciseNameResolver names, ProgramDocumentErrors errors, List<UnresolvedPlace> unresolved)
    {
        if (day is null) { errors.Add(path, "Add the missing day object."); return null; }
        errors.Check(path + ".name", () => Validation.Name(day.Name, "Workout name"));
        errors.Check(path + ".focus", () => Validation.Text(day.Focus, 120, "Focus"));
        errors.Check(path + ".notes", () => Validation.Text(day.Notes, 2000, "Workout notes"));
        errors.Check(path + ".block", () => Validation.Text(day.Block, 80, "Block"));
        errors.Check(path + ".phase", () => Validation.Text(day.Phase, 120, "Phase"));
        errors.Check(path + ".repeatGroup", () => RepeatLinks.ValidateLength(day.RepeatGroup, "Day group"));
        var weeks = Weeks(day, path, errors);
        errors.Check(path + ".exercises", () => Validation.Require(day.IsRestDay ? day.Exercises.Count == 0 : day.Exercises.Count is > 0 and <= 40,
            day.IsRestDay ? "A rest day cannot contain exercises." : "A training day needs between 1 and 40 exercises. Mark a rest day with isRestDay."));
        // A document may hold thousands of rows; past the limit on days it is refused, and past the limit on rows it is not read.
        var converted = day.Exercises.Take(40).Select((exercise, index) =>
            ProgramDocumentExercises.Convert(exercise, $"{path}.exercises[{index}]", names, errors, unresolved)).ToList();
        var exercises = converted.OfType<ConvertedExercise>().ToList();
        // A failed exercise is missing from the list, so superset neighbours can only be judged on a clean day.
        if (exercises.Count == day.Exercises.Count)
        {
            var grouped = SupersetLabels.SeparateReusedLabels(SupersetLabels.MergeNumberedLabels([.. exercises.Select(exercise => exercise.Draft)]));
            errors.Check(path + ".exercises", () => SupersetLabels.Validate(grouped));
            exercises = [.. exercises.Zip(grouped, (exercise, draft) => exercise with { Draft = draft })];
        }
        var draft = new DraftWorkout(Guid.NewGuid(), weeks.FirstOrDefault(1), day.Name ?? "", day.Focus, day.Notes, [], day.Block, day.Phase,
            IsRestDay: day.IsRestDay, RepeatGroup: day.RepeatGroup?.Trim());
        return new(day, draft, weeks, path, exercises);
    }

    private static List<int> Weeks(DocumentDay day, string path, ProgramDocumentErrors errors)
    {
        var at = path + (day.Weeks is null ? ".week" : ".weeks");
        List<int> weeks = day.Weeks ?? [day.Week ?? 0];
        var valid = errors.Check(at, () =>
        {
            Validation.Require(day.Weeks is null || day.Week is null, "Use week or weeks on a day, not both.");
            Validation.Require(weeks.Count > 0, "Name at least one week.");
            Validation.Require(weeks.All(week => week is >= 1 and <= ProgramDocumentLimits.MaxWeek), $"Weeks must be between 1 and {ProgramDocumentLimits.MaxWeek}.");
            Validation.Require(weeks.Distinct().Count() == weeks.Count, "Name each week once.");
        });
        return valid ? weeks : [];
    }
}
