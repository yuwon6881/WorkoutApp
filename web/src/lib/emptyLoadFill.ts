import type { LoggedSet, Session } from '../types';
import { closestResult, kindsWithoutOwnStart, resultsInOtherRows } from './otherRows';
import { repPlan } from './repPlan';
import { validateLoggedWeight } from './validation';
import { loadEntryFor } from './resistanceVariant';
import { loadIsEditable } from './workoutDraft';
import { setKind } from './workoutSetTypes';
import { isPercentLoad, isRelativePercentLoad } from './oneRepMax';
import type { ManualFieldsLog } from './fillProvenance';

/// The loads this feature copied into later sets, by set id, so a later change to the source set can
/// move them again while a load the lifter typed over them is left alone.
export type CopiedLoadsLog = Map<string, number>;

const sameLoad = (left: number, right: number) => Math.abs(left - right) < 1e-4;

/**
 * Entering or logging a load on a working set copies it into the later unlogged sets of the same
 * kind whose load is still empty, so a movement with no history (whose sets start blank) needs its
 * weight typed once. Straight sets fill straight sets and each technique its own kind, warm-ups
 * neither give nor take, and a load the lifter typed, the server prefilled, or a set already logged
 * is never replaced: only empty loads, or ones this copied and nobody has changed since.
 */
export function withEmptyLoadsFilled(draft: Session, exerciseIndex: number, setIndex: number, copied: CopiedLoadsLog,
  manual: ManualFieldsLog = new Map()): Session {
  const exercise = draft.exercises[exerciseIndex];
  const source = exercise?.sets[setIndex];
  if (!exercise || !source || source.weightKg === null || validateLoggedWeight(source.weightKg) || !loadIsEditable(exercise) || loadEntryFor(exercise) === 'none') return draft;
  const sourcePlan = exercise.prescription[setIndex];
  if (source.warmup || sourcePlan?.warmup) return draft;
  const kind = setKind(source, sourcePlan);
  const load = source.weightKg;
  copied.delete(source.id);

  let changed = false;
  const sets: LoggedSet[] = exercise.sets.map((set, index) => {
    if (index <= setIndex || set.done || set.warmup || setKind(set, exercise.prescription[index]) !== kind) return set;
    const plan = exercise.prescription[index];
    if (isPercentLoad(plan?.loadText, plan?.notes) || isRelativePercentLoad(plan?.loadText, plan?.notes)) return set;
    if (manual.get(set.id)?.has('weightKg')) return set;
    const previous = copied.get(set.id);
    const ours = set.weightKg === null || (previous !== undefined && sameLoad(previous, set.weightKg));
    if (!ours || (set.weightKg !== null && sameLoad(set.weightKg, load))) return set;
    copied.set(set.id, load);
    changed = true;
    return { ...set, weightKg: load };
  });
  if (!changed) return draft;
  return { ...draft, exercises: draft.exercises.map((item, index) => index === exerciseIndex ? { ...item, sets } : item) };
}

/**
 * The same for a row with nothing of its own at this gym: a set still without a load, such as one for as
 * many reps as possible or a loaded hold, takes the load of the set logged in the movement's other row
 * that was planned most like it. A load taken from another gym gives way to it too.
 */
export function withLoadsFromOtherRows(draft: Session, exerciseIndex: number, copied: CopiedLoadsLog, manual: ManualFieldsLog = new Map()): Session {
  const exercise = draft.exercises[exerciseIndex];
  if (!exercise || !loadIsEditable(exercise) || loadEntryFor(exercise) === 'none') return draft;
  const unstarted = kindsWithoutOwnStart(exercise, manual);
  let changed = false;
  const sets: LoggedSet[] = exercise.sets.map((set, index) => {
    const plan = exercise.prescription[index];
    const kind = setKind(set, plan);
    if (set.done || !unstarted.has(kind) || isPercentLoad(plan?.loadText, plan?.notes) || isRelativePercentLoad(plan?.loadText, plan?.notes)) return set;
    const previous = copied.get(set.id);
    const elsewhere = set.suggestion?.fromOtherGym && set.reps === null ? set.suggestion.suggestedLoadKg : null;
    const ours = set.weightKg === null || [previous, elsewhere].some(load => load != null && sameLoad(load, set.weightKg!));
    if (!ours) return set;
    const results = resultsInOtherRows(draft.exercises, exerciseIndex, kind).filter(result => result.set.weightKg !== null);
    const load = closestResult(results, repPlan(plan))?.set.weightKg ?? null;
    if (load === null || (set.weightKg !== null && sameLoad(set.weightKg, load))) return set;
    copied.set(set.id, load);
    changed = true;
    return { ...set, weightKg: load };
  });
  if (!changed) return draft;
  return { ...draft, exercises: draft.exercises.map((item, index) => index === exerciseIndex ? { ...item, sets } : item) };
}
