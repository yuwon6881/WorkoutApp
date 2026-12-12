import type { LoggedSet, PreviousRepRecord, SessionExercise, Unit } from '../types';
import { sameLoadKg, toDisplay } from './training';
import { isStrengthSet } from './setTechnique';

export type LivePrResult = {
  kind: 'e1rm' | 'reps' | 'both';
  e1rm: number | null;
  reps: number | null;
  loadKg: number | null;
  isRepsOnly: boolean;
};

// The same rule the server uses when the workout is saved (WorkoutViewBuilder.ComputePrs): a
// working set's estimated 1RM, on system load for full-bodyweight movements, has to beat the
// best of every finished session. Here it must also beat the sets already logged today, so the
// lifter hears about each improvement once. Without finished history there is nothing to beat.
// Technique sets (partials, myo-reps, drop sets) are not straight-set strength, so they neither
// announce a record nor count as one, matching the server.
export function setEstimate(exercise: SessionExercise, set: LoggedSet): number | null {
  if (!isStrengthSet(exercise, set)) return null;
  const load = exercise.loadModel === 'full_bodyweight' ? set.systemLoadKg ?? null
    : exercise.loadModel === 'bodyweight_context_only' || exercise.loadModel === 'reps_only' ? null : set.weightKg;
  return prEstimate(load, set.reps, set.rpe, set.rir);
}

// Records are judged on a floor estimate: effective reps clamp at the 12-rep cap instead of
// returning nothing past it, so 60 kg x 10 at 3 RIR (13 effective reps) counts at the same
// floor as the same set at 2 RIR, and the stronger set is not the one left without a record.
// Mirrors Progression.PrEstimate1Rm on the server; display estimates stay uncapped-null.
function prEstimate(weightKg: number | null, reps: number | null, rpe?: number | null, rir?: string | null): number | null {
  if (rir === '5+') return null;
  if (rpe == null && rir?.trim()) {
    const reserve = Number(rir);
    if (reserve >= 0 && reserve <= 4) rpe = 10 - Math.round(reserve);
  }
  if (weightKg === null || reps === null || weightKg <= 0 || reps <= 0) return null;
  if (rpe !== undefined && rpe !== null && rpe < 6) return null;
  if (reps === 1 && (rpe === undefined || rpe === null || rpe === 10)) return weightKg;
  const total = rpe !== undefined && rpe !== null ? reps + (10 - rpe) : reps;
  return weightKg * (1 + Math.min(total, 12) / 30);
}

export function getLoadKey(exercise: SessionExercise, set: LoggedSet): {
  loadKey: string; comparableLoad: number | null; isRepsOnly: boolean; loadModel: string; resistanceMode: string;
} | null {
  const loadModel = exercise.loadModel ?? 'external';
  const resistanceMode = set.resistanceMode ?? (loadModel === 'full_bodyweight' ? 'bodyweight'
    : loadModel === 'reps_only' || loadModel === 'bodyweight_context_only' ? 'reps_only' : 'external');
  if (exercise.loadModel === 'full_bodyweight') {
    if (set.systemLoadKg == null) return null;
    const rounded = Number(set.systemLoadKg.toFixed(4));
    return { loadKey: JSON.stringify([loadModel, resistanceMode, rounded]), comparableLoad: set.systemLoadKg, isRepsOnly: false, loadModel, resistanceMode };
  }
  if (exercise.loadModel === 'reps_only' || exercise.loadModel === 'bodyweight_context_only') {
    return { loadKey: JSON.stringify([loadModel, resistanceMode, null]), comparableLoad: null, isRepsOnly: true, loadModel, resistanceMode };
  }
  if (set.weightKg === null) return null;
  const rounded = Number(set.weightKg.toFixed(4));
  return { loadKey: JSON.stringify([loadModel, resistanceMode, rounded]), comparableLoad: set.weightKg, isRepsOnly: false, loadModel, resistanceMode };
}

type LoadKey = NonNullable<ReturnType<typeof getLoadKey>>;

const sameComparableLoad = (left: number | null, right: number | null): boolean =>
  left === null || right === null ? left === right : sameLoadKg(left, right);

/// Whether two sets were done at the same load of the same kind, however that weight was stored.
const sameRecordLoad = (left: LoadKey, right: LoadKey): boolean =>
  left.loadModel === right.loadModel && left.resistanceMode === right.resistanceMode &&
  sameComparableLoad(left.comparableLoad, right.comparableLoad);

/// The most reps on record at this load. Older stored records can hold one weight twice, so the
/// highest match counts rather than the first.
function previousRepBest(exercise: SessionExercise, current: LoadKey): number | undefined {
  const matches = (exercise.previousRepRecords ?? []).filter((record: PreviousRepRecord) =>
    record.loadModel === current.loadModel && record.resistanceMode === current.resistanceMode &&
    sameComparableLoad(record.loadKg, current.comparableLoad));
  return matches.length ? Math.max(...matches.map(record => record.reps)) : undefined;
}

/// `sameLiftElsewhere` holds the session's other rows of the same exercise: a set logged there
/// today is already the bar to beat, as the server reads one exercise across its rows.
export function checkLivePr(exercise: SessionExercise, setIndex: number, sameLiftElsewhere: SessionExercise[] = []): LivePrResult | null {
  const set = exercise.sets[setIndex];
  if (!set || !set.done || !isStrengthSet(exercise, set)) return null;
  const others = [
    ...exercise.sets.filter((_, idx) => idx !== setIndex).map(other => ({ row: exercise, set: other })),
    ...sameLiftElsewhere.flatMap(row => row.sets.map(other => ({ row, set: other })))
  ].filter(({ set: other }) => other.done);

  // 1. Check e1RM PR
  let isE1rmPr = false;
  const estimate = setEstimate(exercise, set);
  if (exercise.previousBestE1rmKg != null && estimate !== null && estimate > exercise.previousBestE1rmKg + 1e-4) {
    const earlierEstimates = others
      .filter(({ set: other }) => !other.warmup)
      .map(({ row, set: other }) => setEstimate(row, other) ?? 0);
    if (!earlierEstimates.some(val => val >= estimate - 1e-4)) {
      isE1rmPr = true;
    }
  }

  // 2. Check Rep PR at same comparable load
  let isRepPr = false;
  const loadInfo = getLoadKey(exercise, set);
  if (loadInfo !== null && set.reps != null && set.reps > 0) {
    const prevRepBest = previousRepBest(exercise, loadInfo);
    if (prevRepBest !== undefined && set.reps > prevRepBest) {
      const earlierRepsAtLoad = others
        .filter(({ row, set: other }) => isStrengthSet(row, other))
        .filter(({ row, set: other }) => {
          const otherInfo = getLoadKey(row, other);
          return otherInfo !== null && sameRecordLoad(otherInfo, loadInfo);
        })
        .map(({ set: other }) => other.reps ?? 0);
      if (!earlierRepsAtLoad.some(val => val >= set.reps!)) {
        isRepPr = true;
      }
    }
  }

  if (isE1rmPr && isRepPr) {
    return { kind: 'both', e1rm: estimate, reps: set.reps, loadKg: loadInfo?.comparableLoad ?? null, isRepsOnly: loadInfo?.isRepsOnly ?? false };
  }
  if (isE1rmPr) {
    return { kind: 'e1rm', e1rm: estimate, reps: null, loadKg: null, isRepsOnly: false };
  }
  if (isRepPr) {
    return { kind: 'reps', e1rm: null, reps: set.reps, loadKg: loadInfo?.comparableLoad ?? null, isRepsOnly: loadInfo?.isRepsOnly ?? false };
  }
  return null;
}

/// An estimate, so one decimal place is all it carries; the stored value keeps full precision.
function showEstimate(kg: number, unit: Unit): number {
  return Math.round((toDisplay(kg, unit) ?? 0) * 10) / 10;
}

export function formatExercisePrBadge(exercise: SessionExercise, unit: Unit): string {
  const loadUnit = exercise.weightBasis === 'per_side' ? `${unit}/side` : unit;
  if (exercise.prKind === 'reps') {
    return `Rep best${exercise.prReps != null ? ` · ${exercise.prReps} reps` : ''}`;
  }
  if (exercise.prKind === 'e1rm') {
    return `Estimated strength best${exercise.prE1rmKg != null ? ` · ${showEstimate(exercise.prE1rmKg, unit)} ${loadUnit} est. 1RM` : ''}`;
  }
  if (exercise.prKind === 'both') {
    return `Strength & rep best${exercise.prE1rmKg != null ? ` · ${showEstimate(exercise.prE1rmKg, unit)} ${loadUnit} est. 1RM` : ''}${exercise.prReps != null ? ` · ${exercise.prReps} reps` : ''}`;
  }
  return `PR${exercise.prE1rmKg != null ? ` · ${showEstimate(exercise.prE1rmKg, unit)} ${loadUnit} est. 1RM` : ''}`;
}

export function formatSetPrTag(set: LoggedSet): string {
  if (set.prKind === 'reps') return 'Rep best';
  if (set.prKind === 'e1rm') return 'Estimated strength best';
  if (set.prKind === 'both') return 'Strength & rep best';
  return 'PR';
}
