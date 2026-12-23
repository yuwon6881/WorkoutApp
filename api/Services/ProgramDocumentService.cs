using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// Creates programs from documents written by the user's own AI agent. The agent reads the source and settles what is
/// unclear with the user; the server decides whether the result is a complete program, and saves all of it or nothing.
public sealed class ProgramDocumentService(AppDb db, CatalogService catalog, ProgramService programs)
{
    private const string Operation = "program-document";
    private const int MaxPaths = 10;

    private sealed record Prepared(ProgramCheckView View, ProgramInput? Input, Dictionary<string, Guid> Remember, Dictionary<string, Guid> Library);

    public async Task<List<ExerciseNameMatch>> Match(IReadOnlyList<string> names, CancellationToken ct)
    {
        Validation.Require(names.Count is > 0 and <= ProgramDocumentLimits.MaxNamesPerMatch, $"Send between 1 and {ProgramDocumentLimits.MaxNamesPerMatch} names, each as its own name parameter.");
        foreach (var name in names) Validation.Name(name, "Exercise name", ProgramDocumentLimits.MaxNameLength);
        var resolver = await ExerciseNameResolver.Load(db, catalog, ct);
        return [.. names.Distinct(StringComparer.Ordinal).Select(resolver.Match)];
    }

    /// Everything creation would say, without saving anything.
    public async Task<ProgramCheckView> Check(string json, CancellationToken ct)
        => (await Prepare(ProgramDocumentEnvelope.Read(json), ct)).View;

    /// The request ID makes a retry safe: the same ID and document return the program that was already created.
    public async Task<ProgramCreateResult> Create(string json, Guid? requestId, CancellationToken ct)
    {
        var received = ProgramDocumentEnvelope.Read(json);
        if (received.Errors.Count > 0) return new(null, Refusal(received.Errors));
        Validation.Require(requestId is null || received.RequestId is null || requestId == received.RequestId, "The Idempotency-Key header and requestId in the document must be the same.");
        var id = requestId ?? received.RequestId;
        Validation.Require(id is not null && id != Guid.Empty, "Send a new UUID for each program, as the Idempotency-Key header or as requestId in the document, and repeat it when you retry.");
        var fingerprint = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(received.Canonical)));
        if (await Replay(id!.Value, fingerprint, ct) is { } earlier) return new(earlier, null);

        var prepared = await Prepare(received, ct);
        if (prepared.Input is not { } input) return new(null, prepared.View);
        await using var gate = await MutationLock.Acquire(db, db.CurrentUser, ct);
        if (await Replay(id.Value, fingerprint, ct) is { } concurrent) return new(concurrent, null);
        // An exercise may have been archived since the document was read.
        await programs.Validate(input, ct, allowMissingWorkingRpe: true);
        // Always waiting in the library: only the user makes a program the one they are running.
        var program = await programs.Materialize(input, activate: false, sourceImportId: null, ct);
        program.AllowUnspecifiedEffort = true;
        await RememberedExerciseNames.Remember(db, prepared.Remember, prepared.Library, ct);
        db.Receipts.Add(new MutationReceipt { Id = id.Value, UserId = db.CurrentUser!.Value, Operation = Operation, RequestHash = fingerprint, ResourceId = program.Id });
        await db.SaveChangesAsync(ct);
        await gate.Commit(ct);
        return new(new(program.Id, prepared.View.Program!, prepared.View.Notes, AlreadyCreated: false), null);
    }

    private async Task<ProgramCreatedView?> Replay(Guid id, string fingerprint, CancellationToken ct)
    {
        var receipt = await db.Receipts.AsNoTracking().SingleOrDefaultAsync(row => row.Id == id, ct);
        if (receipt is null) return null;
        Validation.Require(receipt.Operation == Operation && receipt.RequestHash == fingerprint && receipt.ResourceId is not null,
            "This request ID was already used for something else. Use a new one for a different program.", 409);
        var name = await db.Programs.AsNoTracking().Where(program => program.Id == receipt.ResourceId).Select(program => program.Name).SingleOrDefaultAsync(ct);
        Validation.Require(name is not null, "The program this request created has since been deleted. Use a new request ID to create it again.", 409);
        var days = await db.Templates.AsNoTracking().Where(day => day.ProgramId == receipt.ResourceId)
            .Select(day => new { day.Week, day.IsRestDay, Exercises = db.TemplateExercises.Count(exercise => exercise.TemplateId == day.Id) }).ToListAsync(ct);
        return new(receipt.ResourceId!.Value, Shape(name!, [.. days.Select(day => (day.Week, day.IsRestDay, day.Exercises))]), [], AlreadyCreated: true);
    }

    private async Task<Prepared> Prepare(ReceivedProgramDocument received, CancellationToken ct)
    {
        if (received.Content is not { } document) return new(Refusal(received.Errors), null, [], []);
        var names = await ExerciseNameResolver.Load(db, catalog, ct);
        var errors = new ProgramDocumentErrors();
        var places = new List<UnresolvedPlace>();
        var days = ProgramDocumentDays.Convert(document.Program, names, errors, places);
        var unresolved = Unresolved(places);
        if (errors.Any) return new(Refusal(errors.Items, unresolved), null, [], names.Library);

        var expanded = ExpandedProgram.From(document.Program, days, errors);
        var notes = new List<string>();
        var draft = Draft(document.Program, expanded, notes);
        ProgramDocumentFindings.Structure(draft, expanded, errors);
        var contradictions = ProgramDocumentFindings.Contradictions(draft, expanded, document.KeepAsWritten ?? []);
        var input = Input(draft);
        // The rules every saved program meets, whichever way it was made.
        if (!errors.Any && unresolved.Count == 0)
        {
            try { await programs.Validate(input, ct, allowMissingWorkingRpe: true); }
            catch (DomainException error) { errors.Add("$.program", error.Message); }
        }
        if (errors.Any || unresolved.Count > 0 || contradictions.Count > 0)
            return new(Refusal(errors.Items, unresolved, contradictions), null, [], names.Library);

        var remember = Remember(document.Program, days, notes);
        foreach (var (name, id) in remember.Where(link => RememberedExerciseNames.Differs(names.Library, link.Key, link.Value)))
        {
            var written = draft.Workouts.SelectMany(day => day.Exercises).First(exercise => CatalogService.Normalize(exercise.SourceName) == name).SourceName;
            notes.Add($"Later programs that write {written} will link it to {names.NameOf(id)}.");
        }
        notes.AddRange(ProgramDocumentFindings.Notes(draft, names, await db.Users.AsNoTracking().Where(user => user.Id == db.CurrentUser).Select(user => user.TrackRir).SingleOrDefaultAsync(ct)));
        if (document.Program.Days.SelectMany(day => day.Exercises).SelectMany(exercise => exercise.Sets).Any(set => PrintedEffort.IsBelowScale(set.TargetRpe) && string.IsNullOrWhiteSpace(set.Rir)))
            notes.Add("Effort below RPE 6 is saved as reps in reserve, because the app's RPE scale starts at 6. The sent value stays in the set notes.");
        if (await db.Programs.AsNoTracking().AnyAsync(program => program.Name == input.Name, ct)) notes.Add($"The library already has a program named {input.Name}.");
        var links = draft.Workouts.SelectMany(day => day.Exercises).DistinctBy(exercise => (CatalogService.Normalize(exercise.SourceName), exercise.ExerciseId))
            .Select(exercise => new ProgramExerciseLink(exercise.SourceName, exercise.ExerciseId!.Value, names.NameOf(exercise.ExerciseId.Value))).ToList();
        var shape = Shape(input.Name, [.. draft.Workouts.Select(day => (day.Week, day.IsRestDay, day.Exercises.Count))]);
        return new(new(true, "This program can be created.", shape, [], [], [], links, notes), input, remember, names.Library);
    }

    private static ProgramDraft Draft(DocumentProgram source, ExpandedProgram expanded, List<string> notes)
    {
        static int Roles(IEnumerable<DraftWorkout> days) => days.Sum(day => day.Exercises.Count(exercise => !string.IsNullOrWhiteSpace(exercise.RepeatRole)));
        var days = RepeatLinks.Untangle(expanded.Workouts);
        if (Roles(expanded.Workouts) - Roles(days) is > 0 and var dropped)
            notes.Add($"{dropped} repeatRole {(dropped == 1 ? "value was" : "values were")} left out, because one role named two exercises. Those exercises are not linked across weeks.");
        // Numbered by program week here, then counted from one inside each phase when the program is built.
        days = [.. days.Select(day => day with { PhaseWeek = day.Week })];
        return ExerciseSlots.Assign(SegmentedRepTotals.Apply(new ProgramDraft(source.Name.Trim(), days, ProgramCycle.Length(source.SourceWeekDays, days))));
    }

    private static ProgramInput Input(ProgramDraft draft)
        => new(draft.ProgramName, ProgramPhaseNumbering.Number([.. draft.Workouts.Select(day => new ProgramWorkoutInput(day.Week, day.Name, day.Focus, day.Notes,
            [.. day.Exercises.Select(exercise => new TemplateExerciseInput(exercise.ExerciseId, exercise.SourceName, exercise.Notes, [.. exercise.Sets.Select(set => set.ToPrescription())],
                exercise.SequenceGroup, exercise.Substitutions, SlotKey: exercise.SlotKey, RestSeconds: exercise.RestSeconds, DemoUrl: exercise.DemoUrl, DemoLinks: exercise.DemoLinks,
                RepeatRole: exercise.RepeatRole))],
            day.Block, day.Phase, day.PhaseWeek, day.IsRestDay, RepeatGroup: day.RepeatGroup))]));

    /// Only a link the user confirmed is remembered, and only when every use of the name in the program agrees with it.
    private static Dictionary<string, Guid> Remember(DocumentProgram program, List<ConvertedDay> days, List<string> notes)
    {
        var confirmed = program.Days.SelectMany(day => day.Exercises).Where(exercise => exercise.RememberLink)
            .Select(exercise => CatalogService.Normalize(exercise.SourceName)).ToHashSet(StringComparer.Ordinal);
        var remember = new Dictionary<string, Guid>(StringComparer.Ordinal);
        foreach (var uses in days.SelectMany(day => day.Exercises).Select(exercise => exercise.Draft)
            .GroupBy(exercise => CatalogService.Normalize(exercise.SourceName), StringComparer.Ordinal).Where(uses => confirmed.Contains(uses.Key) && uses.Key.Length > 0))
        {
            if (uses.Select(exercise => exercise.ExerciseId).Distinct().Count() == 1) remember[uses.Key] = uses.First().ExerciseId!.Value;
            else notes.Add($"{uses.First().SourceName} is linked to different exercises in this program, so the link is not remembered.");
        }
        return remember;
    }

    private static List<UnresolvedExerciseName> Unresolved(List<UnresolvedPlace> places)
        => [.. places.GroupBy(place => CatalogService.Normalize(place.Match.Name), StringComparer.Ordinal).Select(same =>
        {
            var match = same.First().Match;
            return new UnresolvedExerciseName(match.Name, match.Status, match.Reason ?? "", same.Count(), [.. same.Take(MaxPaths).Select(place => place.Path)], match.Candidates);
        })];

    private static ProgramShape Shape(string name, List<(int Week, bool RestDay, int Exercises)> days)
        => new(name, days.Select(day => day.Week).Distinct().Count(), days.Count(day => !day.RestDay), days.Count(day => day.RestDay), days.Sum(day => day.Exercises),
            [.. days.GroupBy(day => day.Week).OrderBy(week => week.Key).Select(week => week.Count())]);

    private static ProgramCheckView Refusal(List<ProgramDocumentError> errors, List<UnresolvedExerciseName>? unresolved = null, List<ProgramContradiction>? contradictions = null)
    {
        var steps = new List<string>();
        if (errors.Count > 0) steps.Add("Correct each error at its path.");
        if (unresolved is { Count: > 0 }) steps.Add("For each unresolved name, send the exerciseId of the right candidate, or create a custom exercise and send its id. Ask the user when it is not clear.");
        if (contradictions is { Count: > 0 }) steps.Add("Ask the user about each contradiction: correct the exercise, or add its key to keepAsWritten to keep it as printed.");
        return new(false, $"Nothing was saved. {string.Join(" ", steps)}", null, errors, unresolved ?? [], contradictions ?? [], [], []);
    }
}
