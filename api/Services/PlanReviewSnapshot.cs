using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// One exercise of a finished workout, with the fields a program update is worked out from.
public sealed record PlanReviewExercise(Guid Id, int Position, Guid? ExerciseId, string NameSnapshot, string Note, int? RestSeconds,
    string PrescriptionJson, string SequenceGroup, string SubstitutionsJson, Guid? SourceTemplateExerciseId, string BaselineJson, List<Guid> SetIds)
{
    public SessionExercise ToSessionExercise(WorkoutSession session) => new()
    {
        Id = Id, UserId = session.UserId, SessionId = session.Id, Position = Position, ExerciseId = ExerciseId,
        NameSnapshot = NameSnapshot, Note = Note, RestSeconds = RestSeconds, PrescriptionJson = PrescriptionJson,
        SequenceGroup = SequenceGroup, SubstitutionsJson = SubstitutionsJson, SourceTemplateExerciseId = SourceTemplateExerciseId,
        BaselineJson = BaselineJson
    };
}

/// What a workout's plan looked like at the moment it was finished. Finishing leaves out unlogged sets and
/// exercises, so comparing the saved workout with its plan later would read those as changes, and would miss
/// a swap or a pairing whose exercise was never logged. DayRevisions tells which program days were edited since.
public sealed record PlanReviewSnapshot(List<PlanReviewExercise> Exercises, Dictionary<Guid, int> DayRevisions)
{
    public static PlanReviewSnapshot Capture(IEnumerable<SessionExercise> exercises, IEnumerable<CompletedSet> sets, Dictionary<Guid, int> dayRevisions)
    {
        var setIds = sets.OrderBy(set => set.Position).ToLookup(set => set.SessionExerciseId, set => set.Id);
        return new(exercises.OrderBy(row => row.Position).Select(row => new PlanReviewExercise(row.Id, row.Position, row.ExerciseId,
            row.NameSnapshot, row.Note, row.RestSeconds, row.PrescriptionJson, row.SequenceGroup, row.SubstitutionsJson,
            row.SourceTemplateExerciseId, Trimmed(row.BaselineJson), setIds[row.Id].ToList())).ToList(), dayRevisions);
    }

    /// The suggestions a workout started with say nothing about its plan, and are most of the baseline.
    private static string Trimmed(string baselineJson)
    {
        if (baselineJson.Length == 0) return baselineJson;
        var baseline = Json.Read<SessionExerciseBaseline>(baselineJson);
        return Json.Write(baseline with
        {
            ProgressionJson = "", PlannedSets = baseline.PlannedSets.Select(set => set with { SuggestionJson = "" }).ToList()
        });
    }

    /// Whether anything about the plan differs from how the workout started. It only decides if the workout is
    /// worth keeping for a question; what is offered is worked out when the phone asks.
    public static bool ChangedPlan(IEnumerable<SessionExercise> exercises)
        => exercises.Any(row =>
        {
            if (row.SourceTemplateExerciseId is null || row.BaselineJson.Length == 0) return false;
            var baseline = Json.Read<SessionExerciseBaseline>(row.BaselineJson);
            return baseline.ExerciseId != row.ExerciseId || baseline.Note != row.Note || baseline.RestSeconds != row.RestSeconds
                || baseline.SequenceGroup != row.SequenceGroup
                || !Json.Read<List<SetPrescription>>(baseline.PrescriptionJson).SequenceEqual(Json.Read<List<SetPrescription>>(row.PrescriptionJson));
        });

    /// Whether a change still has something to do on a later day, now that time has passed since the finish. A row that
    /// already has it is left out, and on a day edited since, sets are only added or removed while the row still
    /// has the sets the workout started from: otherwise a change carried over by hand would be made twice.
    internal bool StillApplies(PrescriptionDelta sets, bool library, bool note, bool rest, SessionExercise exercise,
        List<SetPrescription> source, TemplateExercise row, WorkoutTemplate day)
    {
        if (library && (row.ExerciseId != exercise.ExerciseId || row.SourceName != exercise.NameSnapshot)) return true;
        if (note && row.Note != exercise.Note) return true;
        if (rest && row.RestSeconds != exercise.RestSeconds) return true;
        if (!sets.Changed) return false;
        var current = Json.Read<List<SetPrescription>>(row.SetsJson);
        if (current.SequenceEqual(Json.Read<List<SetPrescription>>(exercise.PrescriptionJson))) return false;
        var restructures = sets.Replace || sets.Removed.Count > 0 || sets.Appended.Count > 0 || sets.AddedWarmups is { Count: > 0 };
        if (!restructures) return PrescriptionDelta.ChangedPatchCount([sets], current, source) > 0;
        var editedSince = !DayRevisions.TryGetValue(day.Id, out var revision) || revision != day.Revision;
        return !editedSince || current.Select(PrescriptionDelta.Kind).SequenceEqual(source.Select(PrescriptionDelta.Kind));
    }
}
