using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

public sealed partial class WorkoutService
{
    /// The unlogged sets whose reps still hold the fill their current suggestion gave them, rather
    /// than a count the lifter typed. Read before a swap clears the suggestions it replaces.
    private static HashSet<Guid> SetsHoldingRepFill(SessionExercise exercise, IEnumerable<CompletedSet> sets)
    {
        var prescriptions = LoadBasis.ApplyPrescriptions(Json.Read<List<SetPrescription>>(exercise.PrescriptionJson), exercise.Note);
        return sets.Where(set => !set.Done && !set.Warmup && prescriptions.ElementAtOrDefault(set.Position) is { } plan
                && ReadOptional<SetProgressionSuggestion>(set.SuggestionJson) is { } suggestion
                && set.Reps == Progression.PrefillReps(plan, suggestion))
            .Select(set => set.Id).ToHashSet();
    }

    /// Reps the lifter typed stay; reps that only held the replaced exercise's fill (listed in
    /// <paramref name="repFill"/>) take the replacement's own, so a set never shows one exercise's
    /// target over another exercise's count.
    private async Task RefreshReplacementSuggestions(WorkoutSession session, SessionExercise exercise, List<CompletedSet> sets,
        string loadModel, IReadOnlySet<Guid> repFill, CancellationToken ct)
    {
        // Reps and seconds never carry across a timed/reps swap; a timed replacement gets no rep suggestion.
        // A logged set is what was lifted and is never rewritten; it still counts toward the ordinal.
        var timed = exercise.ExerciseId is { } timedId && (await CatalogService.TrackingModesFor(db, [timedId], ct)).ContainsKey(timedId);
        foreach (var set in sets.Where(s => !s.Done))
        {
            if (timed) set.Reps = null;
            else set.DurationSeconds = null;
        }
        // Blank workouts stay manual: swapping an exercise clears incompatible values without
        // prefilling weights, RIR, or progression suggestions from prior history.
        if (SessionStartPlan.IsManual(session)) return;
        if (timed)
        {
            var timedAccount = await LoadRuleReader.ReadAccountContext(db, ct);
            var timedInfo = exercise.ExerciseId is { } timedLoadId
                ? (await progression.LoadInfo([timedLoadId], ct, timedAccount.Unit, timedAccount, session.GymProfileId)).GetValueOrDefault(timedLoadId) : null;
            var timedLoads = TimedGrid(timedInfo);
            var timedHistory = await PreviousExposures(exercise.ExerciseId, exercise.NameSnapshot, ct, session.GymProfileId);
            var timedLast = ProgressionLayoff.Newest(timedHistory.Values.SelectMany(exposures => exposures));
            var timedOrdinal = 0;
            var timedPrescriptions = Json.Read<List<SetPrescription>>(exercise.PrescriptionJson);
            TimedLoad? previousTimed = null;
            foreach (var set in sets.OrderBy(s => s.Position))
            {
                if (set.Warmup) continue;
                timedOrdinal++;
                // A set added in the session has no plan entry; it still starts from its history.
                var timedPlan = timedPrescriptions.ElementAtOrDefault(set.Position) ?? new SetPrescription(null, null, null, null, null, null, null);
                if (!set.Done)
                    set.WeightKg = NoHeavierThanBefore(timedPlan, set.ResistanceMode, TimedStartLoad(timedPlan,
                        timedHistory.GetValueOrDefault(timedOrdinal) ?? [], set.ResistanceMode, timedLast, timedLoads, loadModel, exercise.NameSnapshot),
                        previousTimed, ResistanceVariant.LoadIsHelp(loadModel, set.ResistanceMode, exercise.NameSnapshot));
                previousTimed = new TimedLoad(timedPlan, set.ResistanceMode, set.WeightKg);
            }
            return;
        }
        var prescriptions = LoadBasis.ApplyPrescriptions(Json.Read<List<SetPrescription>>(exercise.PrescriptionJson), exercise.Note);
        var context = ReadOptional<NutritionTrainingContext>(session.NutritionContextJson);
        var result = new NutritionContextResult(context, NutritionContextService.Mode(context, session.StartedAt), context is not null, context?.Confirmed == true, null);
        var bodyWeight = ReadOptional<BodyWeightSnapshot>(session.BodyWeightSnapshotJson);
        var account = await LoadRuleReader.ReadAccountContext(db, ct);
        var userUnit = account.Unit;
        var info = await progression.LoadInfo([exercise.ExerciseId], ct, userUnit, account, session.GymProfileId);
        var step = exercise.ExerciseId is { } id && info.TryGetValue(id, out var found) ? found.StepKg : Progression.DefaultStep(userUnit);
        var histories = await PreviousExposures(exercise.ExerciseId, exercise.NameSnapshot, ct, session.GymProfileId, prescriptions);
        var lastTrained = ProgressionLayoff.Newest(histories.Values.SelectMany(exposures => exposures));
        var oneRepMax = OneRepMaxFor(prescriptions, exercise.LoadModel, exercise.NameSnapshot, histories.Values.SelectMany(rows => rows));
        var workingOrdinal = 0; SetProgressionSuggestion? first = null; SetProgressionSuggestion? straight = null;
        SetPrescription? straightPlan = null;
        var previousOfKind = new Dictionary<string, PlannedSuggestion>();
        foreach (var set in sets.OrderBy(s => s.Position))
        {
            if (set.Warmup) continue;
            workingOrdinal++;
            if (set.Done) continue;
            var prescription = prescriptions.ElementAtOrDefault(set.Position);
            if (prescription is null) continue;
            var enteredReps = set.Reps;
            var mode = ResolveResistanceMode(loadModel, exercise.NameSnapshot);
            var availableLoads = exercise.ExerciseId is { } loadId ? info.GetValueOrDefault(loadId)?.AvailableLoadsKg : null;
            var suggestion = Progression.ForPrescription(prescription, NoHeavierThanBefore(prescription,
                PlanWorkingSet(prescription, histories, workingOrdinal, result.Mode, step, result, mode, loadModel, bodyWeight,
                    availableLoads, lastTrained, oneRepMax, straightPlan, straight, exercise.NameSnapshot),
                previousOfKind, ResistanceVariant.LoadIsHelp(loadModel, mode, exercise.NameSnapshot)));
            if (SetTechniques.Of(prescription) is null) (straight, straightPlan) = (suggestion, prescription);
            previousOfKind[KindOf(prescription)] = new PlannedSuggestion(prescription, suggestion);
            set.WeightKg = suggestion.SuggestedLoadKg; set.SystemLoadKg = suggestion.SuggestedSystemLoadKg;
            var effort = account.TrackRir && HasStartingTarget(prescription, suggestion) ? EffortPrefill.For(prescription) : null;
            set.Rpe = effort?.Rpe; set.Rir = effort?.Rir;
            set.ResistanceMode = mode; set.SuggestionJson = Json.Write(suggestion); first ??= suggestion;
            set.Reps = repFill.Contains(set.Id) ? Progression.PrefillReps(prescription, suggestion) : enteredReps;
        }
        exercise.ProgressionJson = first is null ? "" : Json.Write(new ProgressionView(first.SuggestedLoadKg, first.SuggestedReps, first.Reason,
            null, null, step, first.ProgressionMode, first.NutritionContextRevision));
    }

    private static bool HasStartingTarget(SetPrescription plan, SetProgressionSuggestion suggestion) =>
        suggestion.SourceSessionId is not null || suggestion.SourceDate is not null ||
        (suggestion.SuggestedLoadKg is not null && !PercentageLoad.IsRelative(plan) && PercentageLoad.Parse(plan.LoadText) is not null);

    /// The one-rep max a percentage-based plan needs, or null when no set of it prints a percentage, so
    /// ordinary programs never pay for the estimate.
    private static double? OneRepMaxFor(IEnumerable<SetPrescription> plan, string loadModel, string exerciseName, IEnumerable<SetExposure> history)
        => loadModel == LoadModels.External && !ResistanceVariant.LoadIsHelp(loadModel, ResistanceModes.External, exerciseName)
            && plan.Any(set => !set.Warmup && !PercentageLoad.IsRelative(set) && PercentageLoad.Parse(set.LoadText) is not null)
            ? PercentageLoad.EstimateOneRepMax(history, DateTime.UtcNow)
            : null;

    /// Plans one working set from its own ordinal history first; when a later working set has no
    /// comparable history of its own (for example, an added set with a different RIR or rep target,
    /// or a slot that previously held another technique), it falls back to the closest earlier
    /// working set of the same technique so progression adapts instead of starting blank.
    private SetProgressionSuggestion PlanWorkingSet(SetPrescription prescription,
        Dictionary<int, List<SetExposure>> histories, int workingOrdinal, string mode, double step,
        NutritionContextResult context, string resistanceMode, string loadModel, BodyWeightSnapshot? bodyWeight,
        IReadOnlyList<double>? availableLoads, DateTime? lastTrained, double? oneRepMax,
        SetPrescription? straightPlan, SetProgressionSuggestion? straightSuggestion, string exerciseName = "")
    {
        var exposures = histories.GetValueOrDefault(workingOrdinal) ?? [];
        var suggestion = AddedSet(prescription,
            FollowStraightLoad(prescription, FollowStraightSets(prescription, straightSuggestion,
                MakeSuggestion(prescription, exposures, mode, step, context, resistanceMode, loadModel, bodyWeight,
                    availableLoads, lastTrained, oneRepMax, exerciseName)), straightPlan, straightSuggestion,
                ResistanceVariant.LoadIsHelp(loadModel, resistanceMode, exerciseName)),
            straightPlan, straightSuggestion);
        if (suggestion.SourceSessionId is not null || suggestion.SourceDate is not null ||
            workingOrdinal <= 1 || PercentageLoad.IsRelative(prescription) || PercentageLoad.Parse(prescription.LoadText) is not null)
            return suggestion;
        var fallback = EarlierOrdinalExposures(histories, workingOrdinal, prescription, resistanceMode, loadModel);
        if (fallback is null) return suggestion;
        return MakeSuggestion(prescription, fallback, mode, step, context, resistanceMode, loadModel, bodyWeight,
            availableLoads, lastTrained, oneRepMax, exerciseName);
    }

    private static List<SetExposure>? EarlierOrdinalExposures(Dictionary<int, List<SetExposure>> histories,
        int workingOrdinal, SetPrescription prescription, string resistanceMode, string loadModel)
    {
        var technique = SetTechniques.Of(prescription);
        var repsOnly = loadModel is LoadModels.BodyweightContextOnly or LoadModels.RepsOnly || resistanceMode == ResistanceModes.RepsOnly;
        for (var ordinal = workingOrdinal - 1; ordinal >= 1; ordinal--)
        {
            if (!histories.TryGetValue(ordinal, out var candidate)) continue;
            var comparable = candidate.Any(exposure => exposure.Technique == technique && exposure.Reps is not null &&
                (repsOnly || (loadModel == LoadModels.FullBodyweight
                    ? exposure.ResistanceMode is ResistanceModes.Bodyweight or ResistanceModes.Added or ResistanceModes.Assistance
                    : exposure.ResistanceMode == resistanceMode && exposure.LoadKg is not null)));
            if (comparable) return candidate;
        }
        return null;
    }

    /// A technique never done on this movement before has no history of its own; it starts from the
    /// straight-set load the movement already has rather than from a blank first-time suggestion.
    private SetProgressionSuggestion MakeSuggestion(SetPrescription prescription, IReadOnlyList<SetExposure> exposures,
        string mode, double step, NutritionContextResult context, string resistanceMode, string loadModel,
        BodyWeightSnapshot? bodyWeight, IReadOnlyList<double>? availableLoads = null, DateTime? lastTrained = null,
        double? oneRepMax = null, string exerciseName = "")
    {
        var suggested = Suggest(prescription, exposures, mode, step, context, resistanceMode, loadModel, bodyWeight, availableLoads, lastTrained, exerciseName);
        if (loadModel == LoadModels.External && ResistanceVariant.LoadIsHelp(loadModel, resistanceMode, exerciseName))
            return suggested;
        return PercentageLoad.Apply(prescription, suggested,
            oneRepMax, new LoadOptions(step, AvailableLoadsKg: availableLoads), ProgressionLayoff.Days(lastTrained, DateTime.UtcNow));
    }

    private SetProgressionSuggestion Suggest(SetPrescription prescription, IReadOnlyList<SetExposure> exposures,
        string mode, double step, NutritionContextResult context, string resistanceMode, string loadModel,
        BodyWeightSnapshot? bodyWeight, IReadOnlyList<double>? availableLoads, DateTime? lastTrained, string exerciseName)
    {
        var own = OwnSuggestion(prescription, exposures, mode, step, context, resistanceMode, loadModel, bodyWeight, availableLoads, lastTrained, exerciseName);
        if (SetTechniques.Of(prescription) is null or SetTechniques.Pause or SetTechniques.Tempo || own.SourceSessionId is not null || own.SourceDate is not null) return own;
        var straight = OwnSuggestion(prescription with { Notes = null }, exposures, mode, step, context, resistanceMode, loadModel,
            bodyWeight, availableLoads, lastTrained, exerciseName);
        return straight.SuggestedLoadKg is null && straight.SuggestedSystemLoadKg is null
            ? own
            : FollowStraightSets(prescription, straight, own);
    }

    private static SetProgressionSuggestion OwnSuggestion(SetPrescription prescription, IReadOnlyList<SetExposure> exposures,
        string mode, double step, NutritionContextResult context, string resistanceMode, string loadModel,
        BodyWeightSnapshot? bodyWeight, IReadOnlyList<double>? availableLoads, DateTime? lastTrained, string exerciseName)
        => StartedElsewhere(FromHistory(prescription, exposures, mode, step, context, resistanceMode, loadModel, bodyWeight,
            availableLoads, lastTrained, exerciseName), exposures, loadModel, resistanceMode, exerciseName, availableLoads);

    private static SetProgressionSuggestion FromHistory(SetPrescription prescription, IReadOnlyList<SetExposure> exposures,
        string mode, double step, NutritionContextResult context, string resistanceMode, string loadModel,
        BodyWeightSnapshot? bodyWeight, IReadOnlyList<double>? availableLoads, DateTime? lastTrained, string exerciseName)
    {
        if (loadModel == LoadModels.FullBodyweight)
            return BodyweightProgression.Suggest(prescription, exposures, mode, step, context.Context?.Revision,
                resistanceMode, bodyWeight?.ReferenceKg, availableLoads, DateTime.UtcNow, lastTrained);

        exposures = exposures.Where(exposure => exposure.ResistanceMode == resistanceMode).ToList();
        if (loadModel == LoadModels.External && ResistanceVariant.LoadIsHelp(loadModel, resistanceMode, exerciseName))
            return AssistedExternalProgression.Suggest(prescription, exposures, mode, new LoadOptions(step, AvailableLoadsKg: availableLoads),
                context.Context?.Revision, resistanceMode, DateTime.UtcNow, lastTrained);
        var policyMode = loadModel is LoadModels.BodyweightContextOnly or LoadModels.RepsOnly ? ResistanceModes.RepsOnly : resistanceMode;
        return Progression.Suggest(prescription, exposures, mode, new LoadOptions(step, AvailableLoadsKg: availableLoads),
            context.Context?.Revision, policyMode,
            policyMode == ResistanceModes.RepsOnly ? _ => null : null, DateTime.UtcNow, lastTrained) with { ResistanceMode = resistanceMode };
    }

    /// A timed hold or carry gets no rep-based suggestion, but a loaded one starts from the weight
    /// its set last held, as long as the movement was trained recently enough for that weight to
    /// stand. Bodyweight and loadless holds have no weight to carry.
    /// When the newest session held the movement in two rows, the row timed like this set is read,
    /// as for rep sets, rather than whichever row came first.
    /// A held load from history is where the hold starts, in the gym the lifter is in now: it lands on
    /// a weight this gym has (never heavier for a load, never less help for assistance).
    private static double? TimedStartLoad(SetPrescription prescription, IReadOnlyList<SetExposure> exposures,
        string resistanceMode, DateTime? lastTrained, LoadOptions? loads, string loadModel = LoadModels.External, string exerciseName = "")
    {
        if (resistanceMode is not (ResistanceModes.External or ResistanceModes.Added or ResistanceModes.Assistance)) return null;
        if (ProgressionLayoff.Days(lastTrained, DateTime.UtcNow) is >= ProgressionLayoff.ReduceDays) return null;
        var loaded = exposures.Where(exposure => exposure.ResistanceMode == resistanceMode && exposure.LoadKg is not null).ToList();
        var goal = ProgressionEvidence.Reserve(prescription.Rir, prescription.TargetRpe);
        var load = ProgressionHistory.OnePerSession(loaded, prescription.RepMin, prescription.RepMax ?? prescription.RepMin, goal)
            .FirstOrDefault()?.LoadKg;
        return load is { } kg ? OnGymGrid(kg, resistanceMode, loads, ResistanceVariant.LoadIsHelp(loadModel, resistanceMode, exerciseName)) : null;
    }

    /// Only a grid the lifter set (a weight list, or their own or their equipment's step) moves a held
    /// load: the app's default step is a guess, and a carry logged with 32 kg dumbbells stays 32 kg.
    private static LoadOptions? TimedGrid(ExerciseLoadInfo? info) => info is null || info.Source == LoadSources.App
        ? null : new LoadOptions(info.StepKg, AvailableLoadsKg: info.AvailableLoadsKg);

    private static double OnGymGrid(double kg, string resistanceMode, LoadOptions? loads, bool loadIsHelp = false)
    {
        if (loads is null || !loads.Adjustable || kg <= 0) return kg;
        var below = loads.AtMost(kg);
        var tol = loads.AvailableLoadsKg is { Count: > 0 } ? .00051 : Math.Min(.00051, loads.StepKg / 4);
        if ((!loadIsHelp && resistanceMode != ResistanceModes.Assistance) || below >= kg - tol) return below;
        var above = loads.Next(below);
        return above > below ? above : below;
    }
}
