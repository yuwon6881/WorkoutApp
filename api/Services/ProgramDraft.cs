using Workout.Api.Domain;

namespace Workout.Api.Services;

/// A program that is not saved yet: what the builder sends, and what a program document becomes on its way to one.
/// SourceWeekDays is the longest week the source itself confirms (a ten-day cycle is 10).
public record ProgramDraft(string ProgramName, List<DraftWorkout> Workouts, int? SourceWeekDays = null);

public record DraftWorkout(
    Guid LineId, int Week, string Name, string? Focus, string? Notes, List<DraftExercise> Exercises,
    string? Block = null, string? Phase = null, int PhaseWeek = 1, bool IsRestDay = false,
    int? SourcePage = null, Guid? BlockId = null, Guid? WeekId = null, string? RepeatGroup = null);

public record DraftExercise(
    Guid LineId, string SourceName, Guid? ExerciseId, string? Notes, List<DraftSet> Sets,
    string SequenceGroup = "", List<string>? Substitutions = null, int? SourcePage = null,
    Guid? SlotKey = null, int? RestSeconds = null,
    /// A demonstration video the document links from this exercise name, when it carries one.
    string? DemoUrl = null, Dictionary<string, string>? DemoLinks = null, string? RepeatRole = null);

public record DraftSet(
    int? RepMin, int? RepMax, double? TargetRpe, int? RestSeconds, string? Tempo, string? LoadText, string? Notes,
    string RepsSource = "extracted", string RpeSource = "extracted", string RestSource = "extracted",
    string? RepsText = null, string? RestText = null, string? Rir = null,
    bool Warmup = false, int? SourcePage = null)
{
    public SetPrescription ToPrescription()
        => new(RepMin, RepMax, TargetRpe, RestSeconds, Tempo, LoadText, Notes, RepsText, RestText, Rir, Warmup,
            RepsSource, RpeSource, RestSource, SourcePage: SourcePage);
}
