using Workout.Api.Data;
using Workout.Api.Domain;

namespace Workout.Api.Services;

/// One set after a restore: the existing row it reuses (null for a new row), the baseline snapshot
/// it follows (null for a logged set kept beyond the plan), and its new position.
public sealed record PlanRestoreStep(CompletedSet? Existing, BaselineSetSnapshot? Baseline, int Position);

public sealed record PlanRestoreResult(List<SetPrescription> Prescription, List<PlanRestoreStep> Sets, List<CompletedSet> Removed);

/// Putting a session exercise's plan back to the snapshot taken when the workout started, without
/// losing work: the set count, set types and targets return, an unlogged set returns to its start
/// values, and a logged set keeps what was lifted and its warm-up classification. Unlogged sets
/// outside the plan are removed.
public static class SessionPlanRestore
{
    public static bool PlanDiffers(SessionExerciseBaseline baseline, string prescriptionJson, IReadOnlyCollection<CompletedSet> sets)
    {
        var current = sets.OrderBy(set => set.Position).ToList();
        var target = Apply(baseline, current);
        if (target.Removed.Count > 0 || target.Sets.Count != current.Count) return true;
        for (var index = 0; index < current.Count; index++)
        {
            var step = target.Sets[index];
            if (!ReferenceEquals(step.Existing, current[index])) return true;
            var targetWarmup = !current[index].Done && step.Baseline is { } snapshot ? snapshot.Warmup : current[index].Warmup;
            if (current[index].Warmup != targetWarmup) return true;
        }
        return !ReadPlan(prescriptionJson).Select(Shape).SequenceEqual(target.Prescription.Select(Shape));
    }

    public static PlanRestoreResult Apply(SessionExerciseBaseline baseline, IReadOnlyCollection<CompletedSet> sets)
    {
        var baselinePlan = ReadPlan(baseline.PrescriptionJson);
        var planned = baseline.PlannedSets.OrderBy(set => set.Position).ToList();
        var current = sets.OrderBy(set => set.Position).ToList();
        var loggedTypeMismatch = current.Take(planned.Count)
            .Where((set, index) => set.Done && set.Warmup != planned[index].Warmup).Any();
        var pairs = current.Count < planned.Count || loggedTypeMismatch ? AlignByType(planned, current) : null;
        var entries = new List<(PlanRestoreStep Step, SetPrescription Plan)>();
        var removed = new List<CompletedSet>();
        var straight = baselinePlan.LastOrDefault(set => !set.Warmup) ?? baselinePlan.LastOrDefault();

        SetPrescription PlannedFor(int index, bool warmup)
            => index < baselinePlan.Count
                ? baselinePlan[index]
                : straight is null
                    ? new SetPrescription(null, null, null, null, null, null, null, RepsSource: "userEdited", RpeSource: "userEdited", RestSource: "userEdited", Warmup: warmup)
                    : straight with { Warmup = warmup };

        void KeepBeyondPlan(CompletedSet set)
        {
            if (!set.Done)
            {
                removed.Add(set);
                return;
            }
            var plan = straight is null
                ? new SetPrescription(null, null, null, null, null, null, null, RepsSource: "userEdited", RpeSource: "userEdited", RestSource: "userEdited", Warmup: set.Warmup)
                : straight with { Notes = null, Warmup = set.Warmup };
            entries.Add((new PlanRestoreStep(set, null, entries.Count), plan));
        }

        if (pairs is null)
        {
            for (var index = 0; index < planned.Count; index++)
                entries.Add((new PlanRestoreStep(current.ElementAtOrDefault(index), planned[index], entries.Count), PlannedFor(index, planned[index].Warmup)));
            foreach (var set in current.Skip(planned.Count)) KeepBeyondPlan(set);
        }
        else
        {
            // Sets were removed, so position no longer says which plan slot a row belongs to: a planned
            // slot nothing matches comes back as a fresh row rather than taking over a logged one.
            var nextPlanned = 0;
            var nextCurrent = 0;
            foreach (var (plannedAt, currentAt) in pairs.Append((planned.Count, current.Count)))
            {
                for (; nextPlanned < plannedAt; nextPlanned++)
                    entries.Add((new PlanRestoreStep(null, planned[nextPlanned], entries.Count), PlannedFor(nextPlanned, planned[nextPlanned].Warmup)));
                for (; nextCurrent < currentAt; nextCurrent++) KeepBeyondPlan(current[nextCurrent]);
                if (plannedAt == planned.Count) break;
                entries.Add((new PlanRestoreStep(current[currentAt], planned[plannedAt], entries.Count), PlannedFor(plannedAt, planned[plannedAt].Warmup)));
                nextPlanned = plannedAt + 1;
                nextCurrent = currentAt + 1;
            }
        }

        // Only created sets (Existing is null) obey the logging-order rule: existing rows keep their
        // place, created working sets before the last logged set move right after it, and created
        // warm-ups before the last logged set are dropped with their prescription.
        var lastLogged = entries.FindLastIndex(entry => entry.Step.Existing is { Done: true });
        if (lastLogged >= 0)
        {
            var keptBeforeOrAt = entries.Take(lastLogged + 1).Where(entry => entry.Step.Existing is not null);
            var deferredCreatedWorking = entries.Take(lastLogged)
                .Where(entry => entry.Step.Existing is null && !(entry.Step.Baseline?.Warmup ?? entry.Plan.Warmup));
            var afterLastLogged = entries.Skip(lastLogged + 1);
            entries = [.. keptBeforeOrAt, .. deferredCreatedWorking, .. afterLastLogged];
        }

        var prescription = entries.Select(entry => entry.Plan).ToList();
        var steps = entries.Select((entry, position) => entry.Step with { Position = position }).ToList();
        return new PlanRestoreResult(prescription, steps, removed);
    }

    /// The longest in-order pairing of planned slots with current rows of the same type (warm-up or
    /// working), earliest planned slots first when tied.
    private static List<(int Planned, int Current)> AlignByType(IReadOnlyList<BaselineSetSnapshot> planned, IReadOnlyList<CompletedSet> current)
    {
        var best = new int[planned.Count + 1, current.Count + 1];
        for (var p = planned.Count - 1; p >= 0; p--)
        for (var c = current.Count - 1; c >= 0; c--)
            best[p, c] = planned[p].Warmup == current[c].Warmup
                ? best[p + 1, c + 1] + 1
                : Math.Max(best[p + 1, c], best[p, c + 1]);
        var pairs = new List<(int, int)>();
        for (int p = 0, c = 0; p < planned.Count && c < current.Count;)
        {
            if (planned[p].Warmup == current[c].Warmup) pairs.Add((p++, c++));
            else if (best[p + 1, c] > best[p, c + 1]) p++;
            else if (best[p + 1, c] < best[p, c + 1]) c++;
            else if (current.Skip(c).Any(row => row.Warmup == planned[p].Warmup)) c++;
            else p++;
        }
        return pairs;
    }

    /// Writes a restore result onto the exercise's set rows. Returns the rows that now exist, in order.
    public static List<CompletedSet> ApplyTo(PlanRestoreResult result, Guid userId, Guid sessionExerciseId, Action<CompletedSet> add)
    {
        var rows = new List<CompletedSet>();
        foreach (var step in result.Sets)
        {
            var row = step.Existing;
            if (row is null)
            {
                row = new CompletedSet { UserId = userId, SessionExerciseId = sessionExerciseId };
                add(row);
            }
            row.Position = step.Position;
            if (!row.Done && step.Baseline is { } snapshot)
            {
                row.WeightKg = snapshot.WeightKg;
                row.Reps = snapshot.Reps;
                row.DurationSeconds = null;
                row.Rpe = snapshot.Rpe;
                row.Rir = snapshot.Rir;
                row.Warmup = snapshot.Warmup;
                row.SuggestionJson = snapshot.SuggestionJson;
                row.ResistanceMode = snapshot.ResistanceMode;
                row.SystemLoadKg = snapshot.SystemLoadKg;
            }
            rows.Add(row);
        }
        var ordinal = 0;
        foreach (var row in rows) row.WorkingSetOrdinal = row.Warmup ? null : ++ordinal;
        return rows;
    }

    private static List<SetPrescription> ReadPlan(string json)
        => string.IsNullOrWhiteSpace(json) ? [] : Json.Read<List<SetPrescription>>(json) ?? [];

    private static (bool Warmup, string? Technique, int? RepMin, int? RepMax, double? TargetRpe, string? Rir, int? RestSeconds) Shape(SetPrescription set)
        => (set.Warmup, SetTechniques.Of(set), set.RepMin, set.RepMax, set.TargetRpe, set.Rir, set.RestSeconds);
}
