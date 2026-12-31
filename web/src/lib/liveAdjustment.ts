import type { Exercise, LoggedSet, Session, SessionExercise, SetPrescription, Unit } from '../types';
import { isExternalAssisted, loadEntryFor, type LoadEntry } from './resistanceVariant';
import { isTimedExercise } from './setDuration';
import { effortPatch, effortValue, isUnplannedWorkout, loadIsEditable } from './workoutDraft';
import { setKind, type SetKind } from './workoutSetTypes';
import { isPercentLoad, isRelativePercentLoad } from './oneRepMax';
import { hasStartingTarget } from './setTarget';
import { openSetLoad } from './liveOpenSets';
import { withEmptyLoadsFilled, withLoadsFromOtherRows, type CopiedLoadsLog } from './emptyLoadFill';
import { closestResult, isSameMovement, kindsWithoutOwnStart, resultsInOtherRows, type RowResult } from './otherRows';
import { repPlan, targetReserve } from './repPlan';
import { markTyped, typedEffort, typedLoadOrReps, type ManualFieldsLog } from './fillProvenance';
import { aimedInputs, carriedDeviation, deviationTrend, loadAxisFor, type Deviation, type FilledInputs, type LoadGrid, type RepPlan } from './liveAdjustmentAim';

export type { FilledInputs, LoadGrid } from './liveAdjustmentAim';

import { exerciseLoadGrid } from './exerciseLoadGrid';

export { exerciseLoadGrid, targetReserve };

export type FilledInputsLog = Map<string, FilledInputs>;
export type { CopiedLoadsLog } from './emptyLoadFill';

/** A result edit, the following straight-set adjustments, the loads copied into empty later sets and the
 * same movement's other row form one draft change. */
export function withLoggedSetEdit(draft: Session, ei: number, si: number, patch: Partial<LoggedSet>,
  catalog: Exercise[], unit: Unit, trackRir: boolean, filled: FilledInputsLog, copied: CopiedLoadsLog = new Map(), loadGrid?: LoadGrid,
  manual: ManualFieldsLog = new Map()): Session | null {
  const exercise = draft.exercises[ei];
  if (!exercise?.sets[si] || ('weightKg' in patch && !loadIsEditable(exercise))) return null;
  const edited = { ...draft, exercises: draft.exercises.map((item, index) => index === ei
    ? { ...item, sets: item.sets.map((set, setIndex) => setIndex === si ? { ...set, ...patch } : set) } : item) };
  // Unticking a set takes back what it taught the later sets, so they are re-aimed from what is still logged.
  markTyped(manual, exercise.sets[si].id, patch);
  const unlogged = patch.done === false && exercise.sets[si].done;
  const isResult = patch.done === true || unlogged || 'weightKg' in patch || 'reps' in patch || 'rpe' in patch || 'rir' in patch;
  if (!isResult || isUnplannedWorkout(draft)) return edited;
  const adjusted = withLiveAdjustment(edited, ei, si, loadGrid ?? exerciseLoadGrid(exercise, catalog, unit), trackRir, filled, copied, unlogged, manual);
  return withOtherRowsAimed(withEmptyLoadsFilled(adjusted, ei, si, copied, manual), ei, catalog, unit, trackRir, filled, copied, manual);
}

/// When a movement has another row in the workout with nothing of its own to go by at this gym, that
/// row's untouched sets follow what this one now shows. A row with its own history is left to it.
export function withOtherRowsAimed(draft: Session, ei: number, catalog: Exercise[], unit: Unit, trackRir: boolean,
  filled: FilledInputsLog, copied: CopiedLoadsLog, manual: ManualFieldsLog): Session {
  const source = draft.exercises[ei];
  if (!source || isUnplannedWorkout(draft)) return draft;
  return draft.exercises.reduce((current, row, index) => {
    if (index === ei || !isSameMovement(row, source) || !kindsWithoutOwnStart(row, manual).size) return current;
    const aimed = withLiveAdjustment(current, index, null, exerciseLoadGrid(row, catalog, unit), trackRir, filled, copied, false, manual, false);
    return withLoadsFromOtherRows(aimed, index, copied, manual);
  }, draft);
}

const inputsOf = (set: LoggedSet): FilledInputs => ({
  weightKg: set.weightKg, reps: set.reps, rpe: set.rpe, rir: set.rir ?? null
});
const sameLoadAndReps = (left: FilledInputs, right: FilledInputs) =>
  (left.weightKg === null ? right.weightKg === null : right.weightKg !== null && Math.abs(left.weightKg - right.weightKg) < 1e-4) &&
  left.reps === right.reps;
const sameInputs = (left: FilledInputs, right: FilledInputs) =>
  sameLoadAndReps(left, right) && left.rpe === right.rpe && left.rir === right.rir;
/// A set whose effort is still blank has none the lifter typed, so a workout started before effort
/// was prefilled still counts as holding the fill.
const holds = (current: FilledInputs, fill: FilledInputs) =>
  sameInputs(current, fill) || (sameLoadAndReps(current, fill) && current.rpe === null && current.rir === null);

/// What the sets began with: the server's prefill (the suggestion's load and reps, the program's
/// reserve). A set still holding it, or still holding what an adjustment wrote, is the app's to move.
function baseInputs(set: LoggedSet, plan: SetPrescription | undefined, trackRir: boolean): FilledInputs | null {
  const suggestion = set.suggestion;
  if (!suggestion || !hasStartingTarget(suggestion, plan)) return null;
  return atReserve(suggestion.suggestedLoadKg, suggestion.suggestedReps, plan, trackRir);
}

/// A load and reps at the reserve this set's own plan asks for.
function atReserve(weightKg: number | null, reps: number, plan: SetPrescription | undefined, trackRir: boolean): FilledInputs {
  const effort = trackRir ? effortPatch(Math.round(targetReserve(plan))) : { rpe: null, rir: null };
  return { weightKg, reps, rpe: effort.rpe, rir: effort.rir ?? null };
}

/// Whether an unlogged working set still holds only what the app put there (its starting prefill
/// or the last live-adjustment fill) with nothing typed into load, reps or effort. An open set
/// starts with blank reps rather than the suggestion's rep count.
export function isUntouchedAutoSet(
  set: LoggedSet,
  plan: SetPrescription | undefined,
  trackRir: boolean,
  filled: FilledInputsLog,
  manual: ManualFieldsLog
): boolean {
  if (set.done || set.warmup || plan?.warmup) return false;
  if (typedLoadOrReps(manual, set.id) || typedEffort(manual, set.id)) return false;
  const current = inputsOf(set);
  const lastFilled = filled.get(set.id);
  if (lastFilled && holds(current, lastFilled)) return true;
  const prefill = baseInputs(set, plan, trackRir);
  if (!prefill) return false;
  const expected = repPlan(plan) ? prefill : { ...prefill, reps: null };
  return holds(current, expected);
}


/// The weight actually moved for an entered load, used to compare a set lifted at another load
/// with its plan: the entry itself, or the session's frozen bodyweight plus added load or minus
/// assistance. Null when the load says nothing (plain bodyweight, reps-only, or no bodyweight).
function movedLoad(entry: LoadEntry, referenceKg: number | null | undefined, entered: number | null): number | null {
  if (entered === null) return null;
  if (entry === 'external') return entered > 0 ? entered : null;
  if (referenceKg == null || referenceKg <= 0) return null;
  if (entry === 'added') return referenceKg + entered;
  if (entry === 'assistance') return referenceKg - entered > 0 ? referenceKg - entered : null;
  return null;
}

type Reading = { entry: LoadEntry; referenceKg: number | null | undefined; trackRir: boolean; externalAssisted?: boolean };

/// How many reps the lifter could have done at a set's planned load, from what they logged:
/// load moved × (reps + reserve + 30) is held constant across loads, as the server reads it.
function repsToFailureAtPlan(set: LoggedSet, plannedKg: number | null, goal: number, reading: Reading): number | null {
  if (set.reps === null || set.reps <= 0) return null;
  if (reading.externalAssisted) {
    const sameHelp = set.weightKg === null ? plannedKg === null
      : plannedKg !== null && Math.abs(set.weightKg - plannedKg) < 1e-4;
    if (!sameHelp) return null;
  }
  const reserve = reading.trackRir ? effortValue(set) ?? goal : goal;
  const actual = movedLoad(reading.entry, reading.referenceKg, set.weightKg);
  const planned = movedLoad(reading.entry, reading.referenceKg, plannedKg);
  if (actual === null || planned === null) return set.reps + reserve;
  return (actual * (set.reps + reserve + 30)) / planned - 30;
}

const clampReps = (reps: number, target: RepPlan) => Math.min(target.high, Math.max(target.low, reps));

/// The working sets that can steer and be steered: not warm-ups, and with a rep target.
const steerable = (exercise: SessionExercise, index: number) => !exercise.sets[index].warmup && !exercise.prescription[index]?.warmup;

/// What the first logged set of a movement with no history showed: its load, the reps there that leave
/// that set's target reserve, and the reps to failure the two come to.
type FirstResult = { weightKg: number | null; reps: number; toFailure: number };

/// A first result read from a logged set, and how many reps it had left over beyond that reading. A set
/// for as many reps as possible has no range to hold the reading in.
function resultOf({ set, plan }: RowResult, reading: Reading): { first: FirstResult; surplus: number } | null {
  const target = repPlan(plan);
  const goal = target?.goal ?? targetReserve(plan);
  const toFailure = repsToFailureAtPlan(set, set.weightKg, goal, reading);
  if (toFailure === null) return null;
  const reps = target ? clampReps(Math.round(toFailure - goal), target) : Math.max(1, Math.round(toFailure - goal));
  return { first: { weightKg: set.weightKg, reps, toFailure: reps + goal }, surplus: toFailure - reps - goal };
}

/// For a movement with no history, each kind's first logged set stands in for the server's prefill.
/// Only kinds where no set has history get one, so a set added to a movement with history never steers it.
function firstTimeBaselines(exercise: SessionExercise, reading: Reading): Map<SetKind, FirstResult> {
  const withHistory = new Set<SetKind>();
  const firsts = new Map<SetKind, FirstResult>();
  exercise.sets.forEach((set, index) => {
    if (!steerable(exercise, index)) return;
    const plan = exercise.prescription[index];
    const kind = setKind(set, plan);
    if (baseInputs(set, plan, reading.trackRir)) { withHistory.add(kind); return; }
    if (firsts.has(kind) || !set.done || !repPlan(plan)) return;
    const result = resultOf({ set, plan }, reading);
    if (result) firsts.set(kind, result.first);
  });
  withHistory.forEach(kind => firsts.delete(kind));
  return firsts;
}

/// What a set is steered from: the server's prefill, else (with no history) its kind's first logged set.
function baseFor(set: LoggedSet, plan: SetPrescription | undefined, first: FirstResult | undefined, trackRir: boolean) {
  return baseInputs(set, plan, trackRir) ?? (first ? atReserve(first.weightKg, first.reps, plan, trackRir) : null);
}

/// The reps to failure a set's base counts on at its load. The server plans each set from its own history.
/// With none, no set can count on more than the first one showed: a set that leaves more in reserve than
/// that one gets fewer reps, not the same reps and a reserve that was never there. One that leaves less
/// keeps the reps, since what it gives up in reserve the sets before it have taken.
function countedOn(baseReps: number, target: RepPlan, first: FirstResult | undefined): number {
  return first ? Math.min(first.reps + target.goal, first.toFailure) : clampReps(baseReps, target) + target.goal;
}

/// How far each logged set of every kind landed from its plan, each kind on its own (straight sets
/// with straight sets, each technique with the same technique), ordered by place within its kind.
function loggedDeviations(exercise: SessionExercise, reading: Reading, baselines: Map<SetKind, FirstResult>): Map<SetKind, Deviation[]> {
  const byKind = new Map<SetKind, Deviation[]>();
  const places = new Map<SetKind, number>();
  exercise.sets.forEach((set, index) => {
    if (!steerable(exercise, index)) return;
    const kind = setKind(set, exercise.prescription[index]);
    const position = places.get(kind) ?? 0;
    places.set(kind, position + 1);
    const plan = exercise.prescription[index];
    const target = repPlan(plan);
    const first = baselines.get(kind);
    const base = target && baseFor(set, plan, first, reading.trackRir);
    const actual = set.done && target && base ? repsToFailureAtPlan(set, base.weightKg, target.goal, reading) : null;
    if (!target || base?.reps == null || actual === null) return;
    const list = byKind.get(kind) ?? [];
    list.push({ position, reps: actual - countedOn(base.reps, target, first) });
    byKind.set(kind, list);
  });
  return byKind;
}

/// Re-aims unlogged working sets after a set result changes or after new weights are saved
/// (with no set index). Each kind of set
/// learns from the logged sets of its own kind: how far they landed from their plan today, and
/// their fade across the session (a drop faster than planned is carried forward), so a lifter who
/// went 2 RIR then 1 RIR at the same reps is shown one rep fewer next, then another fewer, or a
/// lighter load where that is closer to the target. A drop set, myo-rep or partials set with none of
/// its kind logged yet follows the load of the straight set before it, as the server starts it (pause
/// and tempo sets keep their own load), and so does a set for
/// as many reps as possible that starts at that load. Barbells and
/// machines, weighted and assisted bodyweight movements (through the session's frozen bodyweight),
/// and reps-only movements all take part; warm-ups and timed holds, which record no effort to read
/// a fade from, are left alone, as is a set the lifter has typed into. A movement with no history
/// starts from its first logged set: the sets after it take its load and the reps that leave their
/// own target reserve, and later sets steer from it as they would from a prefill, filling only sets that
/// are still blank (or hold a load copied into them, or this adjustment's last fill). A row with nothing
/// of its own at this gym (`otherRows.ts`) starts the same way from the set logged in the movement's other
/// row that was planned most like it, until a set of its own is logged.
export function withLiveAdjustment(
  draft: Session, exerciseIndex: number, setIndex: number | null, grid: LoadGrid, trackRir: boolean, filled: FilledInputsLog,
  copied: CopiedLoadsLog = new Map(), unlogged = false, manual: ManualFieldsLog = new Map(), regrid = setIndex === null
): Session {
  const exercise = draft.exercises[exerciseIndex];
  if (!exercise || isUnplannedWorkout(draft) || isTimedExercise(exercise)) return draft;
  if (setIndex !== null && (!(exercise.sets[setIndex]?.done || unlogged) || !steerable(exercise, setIndex))) return draft;
  // An external assisted machine adjusts reps only; its help value is never re-aimed automatically.
  const externalAssisted = isExternalAssisted(exercise);
  const entry: LoadEntry = externalAssisted ? 'none' : loadEntryFor(exercise);
  const reading: Reading = { entry, referenceKg: draft.bodyWeight?.referenceKg, trackRir, externalAssisted };
  const axis = loadAxisFor(entry, reading.referenceKg, grid);
  // A changed increment (regrid) moves untouched sets onto the new step: each set is aimed
  // over whole multiples of that step, so a load left over from the old step is never kept.
  const regridStep = regrid && !grid.availableLoadsKg?.length && grid.stepKg > 0;
  const axisFor = (planned: number | null) => regridStep && planned !== null
    ? loadAxisFor(entry, reading.referenceKg, { stepKg: grid.stepKg, availableLoadsKg: stepMultiplesNear(planned, grid.stepKg) })
    : axis;
  const baselines = firstTimeBaselines(exercise, reading);
  const deviations = loggedDeviations(exercise, reading, baselines);
  const trends = new Map([...deviations].map(([kind, list]) => [kind, deviationTrend(list)]));
  const unstarted = kindsWithoutOwnStart(exercise, manual);
  const fromOtherRow = (kind: SetKind, plan: SetPrescription | undefined, target: RepPlan | null) => {
    if (!target || !unstarted.has(kind) || isPercentLoad(plan?.loadText, plan?.notes)) return null;
    const readable = resultsInOtherRows(draft.exercises, exerciseIndex, kind)
      .filter(({ set }) => (set.reps ?? 0) > 0 && (entry !== 'external' || set.weightKg !== null));
    const closest = closestResult(readable, target);
    return closest && resultOf(closest, reading);
  };

  let changed = false;
  const places = new Map<SetKind, number>();
  const sets: LoggedSet[] = [];
  exercise.sets.forEach((set, index) => {
    sets.push(set);
    if (!steerable(exercise, index)) return;
    const plan = exercise.prescription[index];
    const kind = setKind(set, plan);
    const place = places.get(kind) ?? 0;
    places.set(kind, place + 1);
    if (set.done || typedLoadOrReps(manual, set.id)) return;
    const effortTyped = typedEffort(manual, set.id);
    const target = repPlan(plan);
    const prefill = baseInputs(set, plan, trackRir);
    if (isRelativePercentLoad(plan?.loadText, plan?.notes) || (!prefill && isPercentLoad(plan?.loadText, plan?.notes))) return;
    const other = fromOtherRow(kind, plan, target);
    const first = other?.first ?? baselines.get(kind);
    const base = other ? atReserve(other.first.weightKg, other.first.reps, plan, trackRir) : baseFor(set, plan, first, trackRir);
    const current = inputsOf(set);
    const lastFilled = filled.get(set.id);
    if (!target && prefill) {
      const load = openSetLoad(exercise, sets, index, filled.get(set.id)?.weightKg ?? null);
      if (load === null) return;
      filled.set(set.id, { ...current, weightKg: load });
      copied.delete(set.id);
      changed = true;
      sets[index] = { ...set, weightKg: load };
      return;
    }
    if (!target || !base || base.reps === null) {
      // A first time whose only logged set was unticked has nothing left to steer from: what that
      // set filled in goes back to blank.
      if (!prefill && lastFilled && holds(current, lastFilled)) {
        filled.delete(set.id);
        changed = true;
        sets[index] = { ...set, ...blankInputs(set) };
      }
      return;
    }
    // Only a set still holding the program's fill (or, with no history, still blank), or the last
    // adjustment's, is the app's to move.
    // A typed effort is the lifter's: the load and reps around it are still the app's to move.
    const matches = (fill: FilledInputs) => effortTyped ? sameLoadAndReps(current, fill) : holds(current, fill);
    const untouched = prefill ? matches(prefill) : isBlank(set, copied, effortTyped);
    if (!untouched && !(lastFilled && matches(lastFilled))) return;
    const own = deviations.get(kind);
    const last = own?.at(-1);
    let next: FilledInputs | null;
    if (last) {
      const projected = countedOn(base.reps, target, first) + carriedDeviation(last.reps) + (trends.get(kind) ?? 0) * (place - last.position);
      next = aimedInputs(base, target, projected, axisFor(base.weightKg), trackRir);
    } else if (other) {
      next = aimedInputs(base, target, countedOn(base.reps, target, first) + carriedDeviation(other.surplus), axisFor(base.weightKg), trackRir);
    } else {
      next = kind === 'straight' || kind === 'pause' || kind === 'tempo' ? base : followStraightLoad(exercise, sets, index, base, trackRir);
    }
    const nextWeight = next?.weightKg;
    const snapAxis = nextWeight == null ? null : axisFor(nextWeight);
    if (!last && snapAxis && next && nextWeight != null && (grid.availableLoadsKg?.length || regridStep) &&
        !snapAxis.candidates(nextWeight).some(load => Math.abs(load - nextWeight) < 1e-4)) {
      next = aimedInputs(next, target, (next.reps ?? target.low) + target.goal, snapAxis, trackRir);
    }
    if (next && effortTyped) next = { ...next, rpe: current.rpe, rir: current.rir };
    if (!next || sameInputs(next, current)) return;
    filled.set(set.id, next);
    copied.delete(set.id);
    changed = true;
    sets[index] = { ...set, weightKg: next.weightKg, reps: next.reps, rpe: next.rpe, rir: next.rir };
  });
  if (!changed) return draft;
  return { ...draft, exercises: draft.exercises.map((item, index) => index === exerciseIndex ? { ...item, sets } : item) };
}

/// What a set with no history shows before anything is filled: the program's reps, if the server shows them.
function blankInputs(set: LoggedSet): FilledInputs {
  const suggestion = set.suggestion;
  const shownTarget = suggestion && !suggestion.sourceSessionId && !suggestion.sourceDate ? suggestion.suggestedReps : null;
  return { weightKg: null, reps: shownTarget, rpe: null, rir: null };
}

/// A set with no history the lifter has not filled: no effort, no reps beyond the program's target the
/// server shows there (a first session still pre-fills that count), and no load or only one copied in
/// from an earlier set.
function isBlank(set: LoggedSet, copied: CopiedLoadsLog, effortTyped = false): boolean {
  const suggestion = set.suggestion;
  const shownTarget = suggestion && !suggestion.sourceSessionId && !suggestion.sourceDate ? suggestion.suggestedReps : null;
  if ((set.reps !== null && set.reps !== shownTarget) || (!effortTyped && (set.rpe !== null || (set.rir ?? null) !== null))) return false;
  const copiedLoad = copied.get(set.id);
  return set.weightKg === null || (copiedLoad !== undefined && Math.abs(copiedLoad - set.weightKg) < 1e-4);
}

/// A drop set, myo-rep or partials set that starts at the load of the straight set before it keeps
/// doing so when that straight set was logged or re-aimed at another load; its own reps and effort
/// stay as planned. Pause and tempo sets are excluded by the caller and keep their own load.
function followStraightLoad(exercise: SessionExercise, sets: LoggedSet[], index: number, base: FilledInputs, trackRir: boolean): FilledInputs | null {
  const plan = exercise.prescription[index];
  if (isPercentLoad(plan?.loadText, plan?.notes)) return base;
  for (let before = index - 1; before >= 0; before -= 1) {
    if (!steerable(exercise, before) || setKind(exercise.sets[before], exercise.prescription[before]) !== 'straight') continue;
    const straightBase = baseInputs(exercise.sets[before], exercise.prescription[before], trackRir);
    const followed = straightBase?.weightKg != null && base.weightKg != null && Math.abs(straightBase.weightKg - base.weightKg) < 1e-4;
    if (!followed) return base;
    const load = sets[before].weightKg;
    return load === null ? base : { ...base, weightKg: load };
  }
  return base;
}

/// Whole multiples of a step either side of a load, the loads a changed increment can reach.
function stepMultiplesNear(load: number, stepKg: number): number[] {
  const middle = Math.round(load / stepKg);
  return Array.from({ length: 17 }, (_, i) => Number(((middle + i - 8) * stepKg).toFixed(4)));
}
