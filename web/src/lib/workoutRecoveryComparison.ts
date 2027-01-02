import type { LoggedSet, RestMutationInput, Session, SessionExercise } from '../types';
import type { SetPatch, WorkoutOperation, WorkoutRecoveryRecord } from './workoutRecovery';

export function hasUnresolvedRecovery(record: WorkoutRecoveryRecord): boolean {
  return Boolean(record.pendingStart) || record.conflict || record.operations.length > 0 || !sameWorkoutEdits(record.draft, record.serverSession);
}

/// Coalesce only operations that have not been bound to a request. An already-bound operation
/// may have reached the server, so a later revert must be represented by a compensating patch.
/// Never coalesce across a full save or move a completion ahead of an earlier set patch, or the
/// server's in-order set check can reject the patch and strand the queue.
export function reconcileSetPatchOperation(
  operations: WorkoutOperation[], setId: string, desired: SetPatch, baseline: SetPatch, createdAt: string
): void {
  const afterSave = findLastIndex(operations, operation => operation.type === 'save');
  const latestIndex = findLastIndex(operations, (operation, index) => index > afterSave && operation.type === 'setPatch' && operation.setId === setId);
  const latest = latestIndex < 0 ? null : operations[latestIndex];
  const pendingIndex = findLastIndex(operations, (operation, index) => index > afterSave && operation.type === 'setPatch' && operation.setId === setId && operation.revision === null);
  const desiredIsBaseline = JSON.stringify(desired) === JSON.stringify(baseline);

  if (desiredIsBaseline) {
    if (pendingIndex >= 0) {
      const pending = operations[pendingIndex];
      const blocksLaterDone = pending.type === 'setPatch' && pending.patch.done === true &&
        operations.slice(pendingIndex + 1).some(op => op.type === 'setPatch' && op.patch.done === true);
      if (blocksLaterDone) operations.push({ id: crypto.randomUUID(), type: 'setPatch', setId, patch: desired, revision: null, createdAt });
      else if (pending.type === 'setPatch' && pending.rest) {
        operations[pendingIndex] = { id: crypto.randomUUID(), type: 'rest', rest: pending.rest, revision: null, createdAt: pending.createdAt };
      } else operations.splice(pendingIndex, 1);
    }
    const remainingLatestIndex = findLastIndex(operations, (operation, index) => index > afterSave && operation.type === 'setPatch' && operation.setId === setId);
    const remainingLatest = remainingLatestIndex < 0 ? null : operations[remainingLatestIndex];
    if (remainingLatest?.type === 'setPatch' && remainingLatest.revision !== null && JSON.stringify(remainingLatest.patch) !== JSON.stringify(desired))
      operations.push({ id: crypto.randomUUID(), type: 'setPatch', setId, patch: desired, revision: null, createdAt });
    return;
  }

  if (pendingIndex >= 0) {
    const pending = operations[pendingIndex];
    if (pending.type === 'setPatch' && JSON.stringify(pending.patch) !== JSON.stringify(desired)) {
      const later = operations.slice(pendingIndex + 1);
      const promotesDone = desired.done === true && pending.patch.done !== true;
      const demotesDone = desired.done !== true && pending.patch.done === true;
      if (promotesDone && later.some(op => op.type === 'setPatch')) {
        if (!pending.rest) {
          operations.splice(pendingIndex, 1);
          operations.push({ ...pending, patch: desired, createdAt });
        } else {
          operations.push({ id: crypto.randomUUID(), type: 'setPatch', setId, patch: desired, revision: null, createdAt });
        }
      } else if (demotesDone && later.some(op => op.type === 'setPatch' && op.patch.done === true)) {
        operations.push({ id: crypto.randomUUID(), type: 'setPatch', setId, patch: desired, revision: null, createdAt });
      } else {
        pending.patch = desired;
      }
    }
  } else if (!(latest?.type === 'setPatch' && JSON.stringify(latest.patch) === JSON.stringify(desired))) {
    operations.push({ id: crypto.randomUUID(), type: 'setPatch', setId, patch: desired, revision: null, createdAt });
  }
}

/// Replaces a rejected leading setPatch (and any contiguous setPatch/save prefix) with one full
/// save of the valid draft, preserving any attached rest mutations as standalone rest operations
/// unless the workout is already queued to finish.
export function collapseSetPatchPrefix(operations: WorkoutOperation[], draft: Session, now: string): WorkoutOperation[] {
  let end = 0;
  const preservedRests: WorkoutOperation[] = [];
  while (end < operations.length && (operations[end].type === 'setPatch' || operations[end].type === 'save')) {
    const op = operations[end];
    if (op.type === 'setPatch' && op.rest) {
      preservedRests.push({ id: crypto.randomUUID(), type: 'rest', rest: op.rest, revision: null, createdAt: op.createdAt });
    }
    end++;
  }
  const rest = operations.slice(end);
  const finishing = rest.some(op => op.type === 'finish');
  const save: WorkoutOperation = { id: crypto.randomUUID(), type: 'save', draft, revision: null, createdAt: now };
  return [save, ...(finishing ? [] : preservedRests), ...rest];
}

function normalizedTimestamp(value: string | null | undefined): number | string | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : value;
}

function comparableExerciseSource(exercise: SessionExercise) {
  return {
    prescription: exercise.prescription.map(set => ({ ...set, sourcePage: set.sourcePage ?? null })),
    sourceTemplateExerciseId: exercise.sourceTemplateExerciseId ?? null,
    sourceSlotKey: exercise.sourceSlotKey ?? null,
    sourcePhaseId: exercise.sourcePhaseId ?? null,
    sourcePage: exercise.sourcePage ?? null
  };
}

export function sameWorkoutEdits(left: Session, right: Session): boolean {
  const comparable = (session: Session) => ({
    id: session.id,
    active: session.active,
    startedAt: normalizedTimestamp(session.startedAt),
    finishedAt: normalizedTimestamp(session.finishedAt),
    pausedAt: normalizedTimestamp(session.pausedAt),
    pausedSeconds: session.pausedSeconds ?? 0,
    note: session.note,
    exercises: session.exercises.map(exercise => ({
      id: exercise.id, exerciseId: exercise.exerciseId, name: exercise.name, note: exercise.note,
      ...comparableExerciseSource(exercise), sequenceGroup: exercise.sequenceGroup, substitutions: exercise.substitutions,
      loadModel: exercise.loadModel,
      restSeconds: exercise.restSeconds ?? null,
      sets: exercise.sets.map(set => ({ id: set.id, weightKg: set.weightKg, reps: set.reps, durationSeconds: set.durationSeconds ?? null, rpe: set.rpe, rir: set.rir ?? null, done: set.done, warmup: set.warmup, resistanceMode: set.resistanceMode }))
    }))
  });
  return JSON.stringify(comparable(left)) === JSON.stringify(comparable(right));
}

export function sameWorkoutNonSetEdits(left: Session, right: Session): boolean {
  const comparable = (session: Session) => ({
    id: session.id, note: session.note,
    exercises: session.exercises.map(exercise => ({
      id: exercise.id, exerciseId: exercise.exerciseId, name: exercise.name, note: exercise.note,
      position: exercise.position, ...comparableExerciseSource(exercise), sequenceGroup: exercise.sequenceGroup,
      substitutions: exercise.substitutions, progression: exercise.progression, loadModel: exercise.loadModel,
      restSeconds: exercise.restSeconds ?? null,
      setIds: exercise.sets.map(set => set.id)
    }))
  });
  return JSON.stringify(comparable(left)) === JSON.stringify(comparable(right));
}

/// Whether the plan is still the one the workout started with: the server's last answer said so, and what
/// is shown here differs from that answer in nothing but the sets' own results.
export function planUntouched(shown: Session, answer: Session | undefined): boolean {
  if (answer?.planChanged !== false || !sameWorkoutNonSetEdits(shown, answer)) return false;
  const warmups = (session: Session) => session.exercises.map(exercise => exercise.sets.map(set => set.warmup ? 1 : 0).join('')).join();
  return warmups(shown) === warmups(answer);
}

export function findSetInSession(session: Session, setId: string): LoggedSet | null {
  for (const exercise of session.exercises) {
    for (const set of exercise.sets) {
      if (set.id === setId) return set;
    }
  }
  return null;
}

export function sameSetContent(left: LoggedSet | null, right: LoggedSet | null): boolean {
  if (!left || !right) return left === right;
  return left.weightKg === right.weightKg &&
    left.reps === right.reps &&
    (left.durationSeconds ?? null) === (right.durationSeconds ?? null) &&
    left.rpe === right.rpe &&
    (left.rir ?? null) === (right.rir ?? null) &&
    left.done === right.done &&
    left.warmup === right.warmup &&
    left.resistanceMode === right.resistanceMode;
}

export function canRebaseSetPatch(currentServer: Session, baselineServer: Session, setId: string): boolean {
  if (!sameWorkoutNonSetEdits(currentServer, baselineServer)) return false;
  const currentSet = findSetInSession(currentServer, setId);
  const baselineSet = findSetInSession(baselineServer, setId);
  return Boolean(currentSet && baselineSet && sameSetContent(currentSet, baselineSet));
}

export function canRebaseRestOperation(currentServer: Session, baselineServer: Session, restInput: RestMutationInput): boolean {
  if (!restInput.generation) return true;
  const serverGen = currentServer.rest?.generation;
  const baselineGen = baselineServer.rest?.generation;
  if (!serverGen || serverGen === baselineGen || serverGen === restInput.generation) return true;
  return false;
}

function findLastIndex<T>(values: T[], predicate: (value: T, index: number) => boolean): number {
  for (let index = values.length - 1; index >= 0; index--) if (predicate(values[index], index)) return index;
  return -1;
}
