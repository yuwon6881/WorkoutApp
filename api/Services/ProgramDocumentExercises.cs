using Workout.Api.Domain;

namespace Workout.Api.Services;

/// One written exercise as the app stores it. SetOrigins names the written set behind each stored one.
internal sealed record ConvertedExercise(DraftExercise Draft, string Path, List<int> SetOrigins);
/// A written name the library did not settle, where it was written.
internal sealed record UnresolvedPlace(ExerciseNameMatch Match, string Path);

internal static class ProgramDocumentExercises
{
    public static ConvertedExercise? Convert(DocumentExercise? exercise, string path, ExerciseNameResolver names,
        ProgramDocumentErrors errors, List<UnresolvedPlace> unresolved)
    {
        if (exercise is null) { errors.Add(path, "Add the missing exercise object."); return null; }
        var valid = errors.Check(path + ".sourceName", () => Validation.Name(exercise.SourceName, "Exercise name", ProgramDocumentLimits.MaxNameLength));
        var link = valid ? Link(exercise, path, names, errors, unresolved) : (null, false);
        valid &= errors.Check(path + ".notes", () => Validation.Text(exercise.Notes, 1000, "Exercise notes"));
        valid &= errors.Check(path + ".restSeconds", () => Validation.ExerciseRestSeconds(exercise.RestSeconds));
        valid &= errors.Check(path + ".repeatRole", () => RepeatLinks.ValidateLength(exercise.RepeatRole, "Exercise link"));
        valid &= errors.Check(path + ".sequenceGroup", () => Validation.Text(exercise.SequenceGroup, 8, "Superset label"));
        valid &= errors.Check(path + ".substitutions", () => Validation.Substitutions(exercise.Substitutions));
        string? demo = null;
        valid &= errors.Check(path + ".demoUrl", () => demo = CheckedDemo(exercise.DemoUrl));
        Dictionary<string, string>? demos = null;
        valid &= errors.Check(path + ".demoLinks", () => demos = CheckedDemos(exercise.DemoLinks));

        var sets = new List<DraftSet>();
        var origins = new List<int>();
        var timed = names.IsTimed(link.Id);
        foreach (var (set, index) in exercise.Sets.Select((item, index) => (item, index)))
        {
            if (!ProgramDocumentSets.TryConvert(set, $"{path}.sets[{index}]", exercise.Notes, timed, errors, out var converted)) { valid = false; continue; }
            sets.AddRange(Enumerable.Repeat(converted, set.Count ?? 1));
            origins.AddRange(Enumerable.Repeat(index, set.Count ?? 1));
        }
        if (!valid) return null;
        // An exercise the agent or the account chose keeps that link; a paused rep then marks the sets instead.
        var chosen = exercise.ExerciseId is not null || names.IsRemembered(exercise.SourceName);
        var (pausedId, pausedSets) = PausePrescription.Resolve(names.Library, exercise.SourceName, exercise.Notes, link.Id, sets, preserveChoice: chosen || !link.Settled);
        var id = link.Settled ? pausedId : null;
        if (!errors.Check(path + ".sets", () => Validation.Prescriptions([.. pausedSets.Select(set => set.ToPrescription())], timed: names.IsTimed(id)))) return null;
        return new(new DraftExercise(Guid.NewGuid(), exercise.SourceName, id, exercise.Notes, pausedSets, exercise.SequenceGroup?.Trim() ?? "",
            exercise.Substitutions ?? [], RestSeconds: exercise.RestSeconds, DemoUrl: demo, DemoLinks: demos, RepeatRole: exercise.RepeatRole?.Trim()), path, origins);
    }

    private static (Guid? Id, bool Settled) Link(DocumentExercise exercise, string path, ExerciseNameResolver names,
        ProgramDocumentErrors errors, List<UnresolvedPlace> unresolved)
    {
        if (exercise.ExerciseId is { } chosen)
        {
            if (!names.IsActive(chosen)) errors.Add(path + ".exerciseId", "That exercise is not in the library. Look the name up and use one of the returned ids.");
            return (chosen, true);
        }
        if (exercise.RememberLink) errors.Add(path + ".rememberLink", "Send the exerciseId the user confirmed together with rememberLink.");
        var match = names.Match(exercise.SourceName);
        if (match.ExerciseId is null) unresolved.Add(new(match, path));
        return (match.ExerciseId, match.ExerciseId is not null);
    }

    private static string? CheckedDemo(string? url)
    {
        if (url is null) return null;
        var accepted = DemoLinks.Video(url);
        Validation.Require(accepted is not null, "Use an approved host and a specific video or exercise guide for the demonstration link, or leave it out.");
        return accepted;
    }

    private static Dictionary<string, string>? CheckedDemos(Dictionary<string, string>? links)
    {
        if (links is null) return null;
        var accepted = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (name, url) in links)
        {
            Validation.Name(name, "Demonstration link name", ProgramDocumentLimits.MaxNameLength);
            Validation.Require(!string.IsNullOrWhiteSpace(url), "Add a demonstration link or remove its empty entry.");
            accepted[name] = CheckedDemo(url)!;
        }
        return accepted;
    }
}
