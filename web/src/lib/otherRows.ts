import type { LoggedSet, SessionExercise, SetPrescription } from '../types';
import type { ManualFieldsLog } from './fillProvenance';
import type { RepPlan } from './liveAdjustmentAim';
import { repPlan } from './repPlan';
import { hasStartingTarget } from './setTarget';
import { setKind, type SetKind } from './workoutSetTypes';

/// A workout can hold one movement in two rows (a heavy one, then a lighter one). Each row progresses
/// from its own history, but a row with none at this gym need not start blank once the other has sets
/// logged today: these say when a set reads them, and which one. The watch's `OtherRows.kt` matches.

/// A logged set of another row, with its plan.
export type RowResult = { set: LoggedSet; plan: SetPrescription | undefined };

export function isSameMovement(left: SessionExercise, right: SessionExercise): boolean {
  if ((left.loadModel ?? 'external') !== (right.loadModel ?? 'external')) return false;
  return left.exerciseId || right.exerciseId
    ? left.exerciseId === right.exerciseId
    : left.name.trim().toLowerCase() === right.name.trim().toLowerCase();
}

/// The kinds of set a row leaves to its other rows: nothing of that kind has history at this gym (a
/// start taken from another gym gives way to what was lifted here today), and the lifter has neither
/// logged one here nor typed a weight for one.
export function kindsWithoutOwnStart(exercise: SessionExercise, manual: ManualFieldsLog = new Map()): Set<SetKind> {
  const open = new Set<SetKind>();
  const settled = new Set<SetKind>(['warmup']);
  exercise.sets.forEach((set, index) => {
    const plan = exercise.prescription[index];
    const kind = setKind(set, plan);
    const ownHistory = set.suggestion && hasStartingTarget(set.suggestion, plan) && !set.suggestion.fromOtherGym;
    (set.done || ownHistory || manual.get(set.id)?.has('weightKg') ? settled : open).add(kind);
  });
  settled.forEach(kind => open.delete(kind));
  return open;
}

/// The sets of one kind logged today in the other rows of a row's movement, in workout order.
export function resultsInOtherRows(exercises: readonly SessionExercise[], index: number, kind: SetKind): RowResult[] {
  return exercises.flatMap((row, rowIndex) => rowIndex === index || !isSameMovement(row, exercises[index]) ? []
    : row.sets.map((set, setIndex) => ({ set, plan: row.prescription[setIndex] }))
      .filter(({ set, plan }) => set.done && setKind(set, plan) === kind));
}

/// The result planned most like a set: the nearest rep range, and of equals the last one logged. With
/// no rep target to compare by, the last.
export function closestResult(results: readonly RowResult[], target: RepPlan | null): RowResult | null {
  let closest: RowResult | null = null;
  let nearest = Infinity;
  for (const result of results) {
    const planned = repPlan(result.plan);
    const done = result.set.reps ?? 0;
    const distance = target ? Math.abs((planned?.low ?? done) - target.low) + Math.abs((planned?.high ?? done) - target.high) : 0;
    if (distance > nearest) continue;
    closest = result;
    nearest = distance;
  }
  return closest;
}
