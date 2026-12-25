import type { Exercise, LoggedSet, Session, SessionExercise } from '../types';
import { loadEntryFor, resistanceModeFor } from './resistanceVariant';
import { isTimedExercise } from './setDuration';
import { serverNow } from './serverClock';
import { getSupersetGroup, pairSessionExercises, regroup, removeSessionExercise, unlinkSessionExercise } from './supersets';
import { getSetType } from './setTypes';

export type RemovedSet = {
  exerciseId: string;
  index: number;
  set: LoggedSet;
  prescription: SessionExercise['prescription'][number] | undefined;
};

// The server marks a workout started empty; a planned one whose program was deleted or edited
// elsewhere also loses its plan links but keeps its suggestions. Copies saved before the flag
// existed fall back to the links.
export function isUnplannedWorkout(session: Pick<Session, 'templateId' | 'programId' | 'manual'>): boolean {
  return session.manual ?? (session.templateId === null && session.programId === null);
}

export function blankPrescription(
  restSeconds: number | null = 90,
  loadModel?: Exercise['loadModel'],
  name = ''
): SessionExercise['prescription'][number] {
  return {
    repMin: 8, repMax: 12, targetRpe: 8, restSeconds, tempo: null, loadText: null, notes: null,
    repsText: null, restText: null, rir: null, warmup: false,
    repsSource: 'userEdited', rpeSource: 'userEdited', restSource: 'userEdited',
    resistanceMode: resistanceModeFor(loadModel, name)
  };
}

/// An exercise added during a workout has no plan behind it, so its targets stay empty rather than
/// an invented rep range and effort; the lifter's own entries are the only numbers it shows.
export function unplannedPrescription(loadModel?: Exercise['loadModel'], name = '', restSeconds: number | null = null): SessionExercise['prescription'][number] {
  return { ...blankPrescription(restSeconds, loadModel, name), repMin: null, repMax: null, targetRpe: null };
}

/// The session row for a library exercise added mid-workout: one empty set, in the catalog's own
/// tracking mode so a hold logs seconds from its first set.
export function addedSessionExercise(chosen: Exercise, position: number): SessionExercise {
  return {
    id: crypto.randomUUID(), exerciseId: chosen.id, name: chosen.name, position,
    note: '', sequenceGroup: '', substitutions: [], prescription: [unplannedPrescription(chosen.loadModel, chosen.name)],
    sets: [blankLoggedSet(chosen.loadModel, chosen.name)],
    progression: null, loadModel: chosen.loadModel, trackingMode: chosen.trackingMode, weightBasis: chosen.weightBasis,
    loadStepKg: chosen.loadStepKg, availableLoadsKg: chosen.availableLoadsKg
  };
}

export function blankLoggedSet(loadModel?: Exercise['loadModel'], name = ''): LoggedSet {
  return {
    id: crypto.randomUUID(), position: 0, weightKg: null, reps: null, rpe: null, done: false, warmup: false,
    resistanceMode: resistanceModeFor(loadModel, name)
  };
}

// Adding, removing, or swapping exercises needs the server's catalog and swap rules. Adding or
// removing a set does not: it travels in an ordinary queued full save with stable set identities.
export function exerciseListChanged(current: Session, next: Session): boolean {
  const shape = (session: Session) => session.exercises.map(exercise => ({
    id: exercise.id, exerciseId: exercise.exerciseId, name: exercise.name,
    sequenceGroup: exercise.sequenceGroup, substitutions: exercise.substitutions, loadModel: exercise.loadModel
  }));
  return JSON.stringify(shape(current)) !== JSON.stringify(shape(next));
}

// In a planned workout, one more set can repeat the previous entry. In a blank workout every set is manual.
export function withSetAdded(draft: Session, exerciseIndex: number): Session {
  return mapExercise(draft, exerciseIndex, item => {
    if (isUnplannedWorkout(draft)) return {
      ...item,
      sets: [...item.sets, { ...blankLoggedSet(item.loadModel, item.name), position: item.sets.length }],
      prescription: [...item.prescription, unplannedPrescription(item.loadModel, item.name, item.restSeconds ?? null)]
    };
    const prevSet = item.sets.at(-1);
    const prevPlan = item.prescription.at(-1);
    const timed = isTimedExercise(item);
    // Adding after an AMRAP set copies load and targets from the closest earlier straight, non-AMRAP
    // working set; without one, reps and effort stay empty rather than repeating a 1-rep / 0 RIR stub.
    if (prevPlan && !prevSet?.warmup && getSetType(prevPlan) === 'amrap') {
      let sourceIndex = -1;
      for (let i = item.sets.length - 2; i >= 0; i -= 1) {
        const candidatePlan = item.prescription[i];
        if (!item.sets[i].warmup && !candidatePlan?.warmup && (!candidatePlan || getSetType(candidatePlan) === 'normal')) {
          sourceIndex = i;
          break;
        }
      }
      const sourceSet = sourceIndex >= 0 ? item.sets[sourceIndex] : undefined;
      const sourcePlan = sourceIndex >= 0 ? item.prescription[sourceIndex] : undefined;
      const mode = sourceSet?.resistanceMode ?? prevSet?.resistanceMode ?? sourcePlan?.resistanceMode ?? prevPlan.resistanceMode;
      return {
        ...item,
        sets: [
          ...item.sets,
          {
            id: crypto.randomUUID(), position: item.sets.length,
            weightKg: sourceSet ? sourceSet.weightKg ?? null : prevSet?.weightKg ?? null,
            reps: timed || !sourceSet ? null : sourceSet.reps ?? null,
            durationSeconds: null, rpe: null, done: false, warmup: false, resistanceMode: mode
          }
        ],
        prescription: [
          ...item.prescription,
          {
            ...sourcePlan,
            repMin: sourcePlan ? sourcePlan.repMin : null,
            repMax: sourcePlan ? sourcePlan.repMax : null,
            targetRpe: timed || !sourcePlan ? null : sourcePlan.targetRpe,
            restSeconds: sourcePlan?.restSeconds ?? prevPlan.restSeconds ?? 90,
            tempo: null, loadText: null, notes: null,
            repsText: timed ? sourcePlan?.repsText ?? null : null,
            restText: null,
            rir: timed || !sourcePlan ? null : sourcePlan.rir ?? null,
            warmup: false, repsSource: 'userEdited', rpeSource: 'userEdited', restSource: 'userEdited', resistanceMode: mode
          }
        ]
      };
    }
    const mode = prevSet?.resistanceMode ?? prevPlan?.resistanceMode;
    return {
      ...item,
      sets: [
        ...item.sets,
        {
          id: crypto.randomUUID(), position: item.sets.length,
          weightKg: prevSet?.weightKg ?? null, reps: timed ? null : prevSet?.reps ?? null, durationSeconds: null, rpe: null,
          done: false, warmup: false, resistanceMode: mode
        }
      ],
      prescription: [
        ...item.prescription,
        {
          ...prevPlan,
          repMin: prevPlan ? prevPlan.repMin : timed ? null : 8,
          repMax: prevPlan ? prevPlan.repMax : timed ? null : 12,
          targetRpe: timed ? null : prevPlan ? (prevPlan.warmup ? null : prevPlan.targetRpe) : 8,
          restSeconds: prevPlan?.restSeconds ?? 90, tempo: null, loadText: null, notes: null,
          repsText: timed ? prevPlan?.repsText ?? null : null, restText: null,
          // A warm-up's dash is not a working-set reserve, so only a working set's target carries over.
          rir: timed || prevPlan?.warmup ? null : prevPlan?.rir ?? null, warmup: false,
          repsSource: 'userEdited', rpeSource: 'userEdited', restSource: 'userEdited', resistanceMode: mode
        }
      ]
    };
  });
}

const withSetPositions = (sets: LoggedSet[]): LoggedSet[] =>
  sets.map((set, position) => set.position === position ? set : { ...set, position });

export function withSetRemoved(draft: Session, exerciseIndex: number, setIndex: number): { next: Session; removed: RemovedSet } | null {
  const exercise = draft.exercises[exerciseIndex];
  const set = exercise?.sets[setIndex];
  if (!exercise || !set || exercise.sets.length <= 1) return null;
  const next = mapExercise(draft, exerciseIndex, item => ({
    ...item,
    sets: withSetPositions(item.sets.filter((_, j) => j !== setIndex)),
    prescription: item.prescription.filter((_, j) => j !== setIndex)
  }));
  return { next, removed: { exerciseId: exercise.id, index: setIndex, set, prescription: exercise.prescription[setIndex] } };
}

// Undo puts the same set back, with its identity and logged values. An unlogged working set that
// would land before a logged set goes right after the last logged set; an unlogged warm-up is not
// brought back once a later set is logged; a logged set always returns to its original place.
export function withSetRestored(draft: Session, removed: RemovedSet): Session | null {
  const exerciseIndex = draft.exercises.findIndex(item => item.id === removed.exerciseId);
  const exercise = draft.exercises[exerciseIndex];
  if (!exercise || exercise.sets.length >= 24 || exercise.sets.some(set => set.id === removed.set.id)) return null;
  let at = Math.max(0, Math.min(removed.index, exercise.sets.length));
  if (!removed.set.done) {
    const lastLogged = exercise.sets.reduce((last, set, index) => set.done ? index : last, -1);
    const warmup = Boolean(removed.set.warmup || removed.prescription?.warmup);
    if (warmup && lastLogged >= at) return null;
    if (!warmup && at <= lastLogged) at = lastLogged + 1;
  }
  return mapExercise(draft, exerciseIndex, item => ({
    ...item,
    sets: withSetPositions([...item.sets.slice(0, at), removed.set, ...item.sets.slice(at)]),
    prescription: removed.prescription && item.prescription.length >= at
      ? [...item.prescription.slice(0, at), removed.prescription, ...item.prescription.slice(at)]
      : item.prescription
  }));
}

const withPositions = (exercises: SessionExercise[]): SessionExercise[] =>
  exercises.map((exercise, position) => ({ ...exercise, position }));

export function withExercisesPaired(draft: Session, idA: string, idB: string): Session {
  return { ...draft, exercises: withPositions(pairSessionExercises(draft.exercises, idA, idB)) };
}

export function withExerciseUnlinked(draft: Session, id: string): Session {
  return { ...draft, exercises: withPositions(unlinkSessionExercise(draft.exercises, id)) };
}

export function withExerciseRemoved(draft: Session, exerciseIndex: number): Session {
  const target = draft.exercises[exerciseIndex];
  if (!target) return draft;
  return { ...draft, exercises: withPositions(removeSessionExercise(draft.exercises, target.id)) };
}

/// Keeps the open exercise open by id across reorder, pair, unlink, or remove.
export function activeIndexForNext(before: Session, after: Session, active: number): number {
  const openId = before.exercises[active]?.id;
  if (openId) {
    const found = after.exercises.findIndex(exercise => exercise.id === openId);
    if (found >= 0) return found;
  }
  return indexAfterRemoval(active, after.exercises.length);
}

// The lifter's order for the session. Supersets stay intact: dragging inside a group reorders and
// renumbers it, dragging a partner outside moves the whole group, and dropping onto a group lands
// before or after it without splitting partners apart.
export function withExerciseMoved(draft: Session, from: number, to: number): Session {
  const exercises = draft.exercises;
  const count = exercises.length;
  if (from === to || from < 0 || to < 0 || from >= count || to >= count) return draft;

  const groupSize = (list: SessionExercise[], group: string) =>
    group ? list.filter(exercise => getSupersetGroup(exercise.sequenceGroup) === group).length : 0;
  const fromGroup = getSupersetGroup(exercises[from].sequenceGroup);
  const movingGroup = groupSize(exercises, fromGroup) >= 2 ? fromGroup : '';
  const targetGroup = getSupersetGroup(exercises[to].sequenceGroup);

  let next: SessionExercise[];
  if (movingGroup && targetGroup === movingGroup) {
    next = [...exercises];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    next = regroup(next, movingGroup);
  } else {
    const moving = movingGroup
      ? exercises.filter(exercise => getSupersetGroup(exercise.sequenceGroup) === movingGroup)
      : [exercises[from]];
    const movingIds = new Set(moving.map(exercise => exercise.id));
    const rest = exercises.filter(exercise => !movingIds.has(exercise.id));
    const target = exercises[to];
    const targetIndex = rest.findIndex(exercise => exercise.id === target.id);
    if (targetIndex < 0) return draft;

    let insertAt = to > from ? targetIndex + 1 : targetIndex;
    if (groupSize(rest, targetGroup) >= 2) {
      const start = rest.findIndex(exercise => getSupersetGroup(exercise.sequenceGroup) === targetGroup);
      let end = start;
      while (end + 1 < rest.length && getSupersetGroup(rest[end + 1].sequenceGroup) === targetGroup) end++;
      insertAt = to > from ? end + 1 : start;
    }
    next = [...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)];
    if (movingGroup) next = regroup(next, movingGroup);
  }

  const unchanged = next.length === exercises.length && next.every((exercise, index) =>
    exercise.id === exercises[index].id && exercise.sequenceGroup === exercises[index].sequenceGroup);
  return unchanged ? draft : { ...draft, exercises: withPositions(next) };
}

/// Which exercise is open once one has been taken out: the same position, or the new last one.
export function indexAfterRemoval(active: number, remainingCount: number): number {
  return Math.max(0, Math.min(active, remainingCount - 1));
}

function mapExercise(draft: Session, exerciseIndex: number, update: (exercise: SessionExercise) => SessionExercise): Session {
  return { ...draft, exercises: draft.exercises.map((item, i) => (i === exerciseIndex ? update(item) : item)) };
}

// Sets are numbered the way the lifter counts them: warm-ups as W1, W2… and working sets from 1.
export function setNumberLabel(exercise: SessionExercise, setIndex: number): { label: string; warmup: boolean } {
  const isWarmup = (i: number) => Boolean(exercise.sets[i]?.warmup || exercise.prescription[i]?.warmup);
  const warmup = isWarmup(setIndex);
  let count = 0;
  for (let i = 0; i <= setIndex; i += 1) if (isWarmup(i) === warmup) count += 1;
  return { label: warmup ? `W${count}` : String(count), warmup };
}

/// Sets are logged in order: a set waits until every set before it in its exercise is logged.
/// Returns the first earlier set still to log, or -1 when this one may be logged now.
export function earlierPendingSet(exercise: SessionExercise, setIndex: number): number {
  return exercise.sets.slice(0, setIndex).findIndex(set => !set.done);
}

/// Why this set cannot be logged yet, naming the set to log first; null when it can be.
export function setOrderProblem(exercise: SessionExercise, setIndex: number): string | null {
  const waitingFor = earlierPendingSet(exercise, setIndex);
  if (waitingFor < 0) return null;
  const { label, warmup } = setNumberLabel(exercise, waitingFor);
  return `Log ${warmup ? `warm-up ${label.slice(1)}` : `set ${label}`} first, or remove it if you are skipping it.`;
}

export function nextPendingSet(exercise: SessionExercise | undefined): number {
  return exercise ? exercise.sets.findIndex(set => !set.done) : -1;
}

// Effort is recorded as RIR; RPE is kept alongside as 10 − RIR for sets below 5 RIR.
export function effortValue(set: Pick<LoggedSet, 'rir' | 'rpe'>): number | null {
  if (set.rir === '5+') return 5;
  return set.rpe !== null ? Math.round(10 - set.rpe) : null;
}

export function effortPatch(value: number | null): Pick<LoggedSet, 'rpe' | 'rir'> {
  if (value === null) return { rpe: null, rir: null };
  return value >= 5 ? { rpe: null, rir: '5+' } : { rpe: 10 - value, rir: String(value) };
}

// The exercise, not the set, decides whether there is a load to enter: a plain pull-up is bodyweight.
export function loadIsEditable(exercise: Pick<SessionExercise, 'name' | 'loadModel'>): boolean {
  const entry = loadEntryFor(exercise);
  return entry !== 'bodyweight' && entry !== 'none';
}

/// Server-derived restore and record information follows its answers without overwriting local edits.
export function withServerFlags(draft: Session, saved: Session): Session {
  if (draft.id !== saved.id) return draft;
  const rows = new Map(saved.exercises.map(exercise => [exercise.id, exercise]));
  let changed = false;
  const exercises = draft.exercises.map(exercise => {
    const row = rows.get(exercise.id);
    if (!row || row.exerciseId !== exercise.exerciseId) return exercise;
    const canRestore = Boolean(row.canRestore);
    const { previousBestE1rmKg, previousRepRecords, previousHoldRecords } = row;
    if (canRestore === Boolean(exercise.canRestore) && previousBestE1rmKg === exercise.previousBestE1rmKg &&
        JSON.stringify(previousRepRecords) === JSON.stringify(exercise.previousRepRecords) &&
        JSON.stringify(previousHoldRecords) === JSON.stringify(exercise.previousHoldRecords)) return exercise;
    changed = true;
    return { ...exercise, canRestore, previousBestE1rmKg, previousRepRecords, previousHoldRecords };
  });
  return changed ? { ...draft, exercises } : draft;
}

/// The moment an edit happened, in server time. Clamps client timing timestamps to at least the workout's start and active pause so small
/// backward clock skew or NTP adjustments never trigger a 409 conflict loop.
export function workoutEventIso(session: Pick<Session, 'startedAt' | 'pausedAt'>, nowMs = serverNow()): string {
  const startedMs = Date.parse(session.startedAt);
  const pausedMs = session.pausedAt ? Date.parse(session.pausedAt) : Number.NaN;
  const floorMs = Math.max(
    Number.isFinite(startedMs) ? startedMs : 0,
    Number.isFinite(pausedMs) ? pausedMs : 0
  );
  return new Date(Math.max(nowMs, floorMs)).toISOString();
}

/// Computes the updated workout timing fields for an active duration adjustment, matching the API:
/// shortening increases pausedSeconds (preserving startedAt and its calendar day), while lengthening
/// past wall-clock time resets pausedSeconds to 0 and moves startedAt earlier.
export function withAdjustedDuration(session: Session, durationSeconds: number, occurredAt: string): Session {
  const referenceMs = session.pausedAt ? Date.parse(session.pausedAt) : Date.parse(occurredAt);
  const startedMs = Date.parse(session.startedAt);
  const wallSeconds = Math.max(0, Math.round((referenceMs - startedMs) / 1000));
  const desiredPaused = wallSeconds - durationSeconds;
  if (desiredPaused >= 0) {
    return { ...session, pausedSeconds: desiredPaused };
  }
  return {
    ...session,
    pausedSeconds: 0,
    startedAt: new Date(referenceMs - durationSeconds * 1000).toISOString()
  };
}
