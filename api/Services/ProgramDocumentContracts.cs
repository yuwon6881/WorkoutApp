namespace Workout.Api.Services;

/// The program document an agent sends, version 2 (docs/PROGRAM_DOCUMENT_V2.md). It holds one version of one
/// program: the agent settles choices and unclear details with the user first, and the server checks the rest.
internal sealed class ProgramDocument
{
    public required DocumentProgram Program { get; init; }
    /// Keys of contradictions in the source that the user chose to keep as printed.
    public List<string>? KeepAsWritten { get; init; }
}

internal sealed class DocumentProgram
{
    public required string Name { get; init; }
    public int? SourceWeekDays { get; init; }
    public required List<DocumentDay> Days { get; init; }
}

internal sealed class DocumentDay
{
    public int? Week { get; init; }
    /// The same day in each listed week, instead of writing it out once per week.
    public List<int>? Weeks { get; init; }
    public required string Name { get; init; }
    public string? Focus { get; init; }
    public string? Notes { get; init; }
    public string? Block { get; init; }
    public string? Phase { get; init; }
    public bool IsRestDay { get; init; }
    public string? RepeatGroup { get; init; }
    public required List<DocumentExercise> Exercises { get; init; }
}

internal sealed class DocumentExercise
{
    public required string SourceName { get; init; }
    /// The library or custom exercise the agent chose for a name the library does not settle.
    public Guid? ExerciseId { get; init; }
    /// The user confirmed this link, so later programs that write the same name use it too.
    public bool RememberLink { get; init; }
    public string? Notes { get; init; }
    public string? RepeatRole { get; init; }
    public string? SequenceGroup { get; init; }
    public List<string>? Substitutions { get; init; }
    public int? RestSeconds { get; init; }
    public string? DemoUrl { get; init; }
    public Dictionary<string, string>? DemoLinks { get; init; }
    public required List<DocumentSet> Sets { get; init; }
}

internal sealed class DocumentSet
{
    /// How many identical sets this entry stands for.
    public int? Count { get; init; }
    public string? Type { get; init; }
    public int? RepMin { get; init; }
    public int? RepMax { get; init; }
    public double? TargetRpe { get; init; }
    public string? Rir { get; init; }
    public int? RestSeconds { get; init; }
    public string? Tempo { get; init; }
    public string? LoadText { get; init; }
    public string? Notes { get; init; }
    public string? RepsText { get; init; }
    public string? RestText { get; init; }
}

public static class ExerciseMatchStatus
{
    /// The name is this exercise.
    public const string Linked = "linked";
    /// The closest exercise leaves out words the name carries.
    public const string Check = "check";
    /// Two exercises answer to the name.
    public const string Ambiguous = "ambiguous";
    public const string None = "none";
}

public sealed record ExerciseCandidate(Guid ExerciseId, string Name, string Muscle, string Equipment, bool Custom, bool AtActiveGym);
public sealed record ExerciseNameMatch(string Name, string Status, Guid? ExerciseId, string? ExerciseName, string? Reason,
    List<ExerciseCandidate> Candidates);

public sealed record ProgramDocumentError(string Path, string Message);
/// One written name the agent has to settle, once however many times the program uses it.
public sealed record UnresolvedExerciseName(string Name, string Status, string Message, int Occurrences, List<string> Paths,
    List<ExerciseCandidate> Candidates);
public sealed record ProgramContradiction(string Key, string Path, string Message, int Occurrences = 1);
public sealed record ProgramExerciseLink(string Name, Guid ExerciseId, string ExerciseName);
public sealed record ProgramShape(string Name, int Weeks, int Workouts, int RestDays, int Exercises, List<int> DaysPerWeek);

public sealed record ProgramCheckView(bool Ready, string Message, ProgramShape? Program, List<ProgramDocumentError> Errors,
    List<UnresolvedExerciseName> Unresolved, List<ProgramContradiction> Contradictions, List<ProgramExerciseLink> Links, List<string> Notes);
/// Never carries the program itself: a long one would pass the response limit some agents have.
public sealed record ProgramCreatedView(Guid ProgramId, ProgramShape Program, List<string> Notes, bool AlreadyCreated, string Url = "");
/// Exactly one is set: the program that was created, or what stopped it.
public sealed record ProgramCreateResult(ProgramCreatedView? Created, ProgramCheckView? Refused);
