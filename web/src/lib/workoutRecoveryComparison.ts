import type { LoggedSet, Session, SessionExercise } from '../types';
import type { WorkoutRecoveryRecord } from './workoutRecovery';

/// Equal as JSON, where a missing field and an undefined one are the same: without writing either out, and
/// without looking inside what is the same object on both sides, which is nearly all of a workout.
export function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) return false;
  if (Array.isArray(left) || Array.isArray(right))
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => sameJson(value, right[index]));
  const a = left as Record<string, unknown>; const b = right as Record<string, unknown>;
  return Object.keys(a).every(key => sameJson(a[key], b[key])) && Object.keys(b).every(key => b[key] === undefined || a[key] !== undefined);
}

export function hasUnresolvedRecovery(record: WorkoutRecoveryRecord): boolean {
  return Boolean(record.pendingStart) || record.conflict || record.operations.length > 0 || !sameWorkoutEdits(record.draft, record.serverSession);
}

function normalizedTimestamp(value: string | null | undefined): number | string | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : value;
}

const sameOrAbsent = (left: unknown, right: unknown) => (left ?? null) === (right ?? null);

function samePrescription(left: SessionExercise['prescription'], right: SessionExercise['prescription']): boolean {
  return left === right || left.length === right.length && left.every((set, index) => set === right[index]
    || sameJson({ ...set, sourcePage: set.sourcePage ?? null }, { ...right[index], sourcePage: right[index].sourcePage ?? null }));
}

/// An exercise's own plan: all of it except the sets, and what the server works out for them.
function sameExercisePlan(left: SessionExercise, right: SessionExercise): boolean {
  return left.id === right.id && left.exerciseId === right.exerciseId && left.name === right.name && left.note === right.note
    && left.sequenceGroup === right.sequenceGroup && left.loadModel === right.loadModel
    && sameOrAbsent(left.restSeconds, right.restSeconds)
    && sameOrAbsent(left.sourceTemplateExerciseId, right.sourceTemplateExerciseId) && sameOrAbsent(left.sourceSlotKey, right.sourceSlotKey)
    && sameOrAbsent(left.sourcePhaseId, right.sourcePhaseId) && sameOrAbsent(left.sourcePage, right.sourcePage)
    && sameJson(left.substitutions, right.substitutions) && samePrescription(left.prescription, right.prescription);
}

function sameExercises(left: Session, right: Session, same: (left: SessionExercise, right: SessionExercise) => boolean): boolean {
  return left.exercises === right.exercises || left.exercises.length === right.exercises.length
    && left.exercises.every((exercise, index) => exercise === right.exercises[index] || same(exercise, right.exercises[index]));
}

export function sameWorkoutEdits(left: Session, right: Session): boolean {
  if (left === right) return true;
  return left.id === right.id && left.active === right.active && left.note === right.note
    && (left.pausedSeconds ?? 0) === (right.pausedSeconds ?? 0)
    && normalizedTimestamp(left.startedAt) === normalizedTimestamp(right.startedAt)
    && normalizedTimestamp(left.finishedAt) === normalizedTimestamp(right.finishedAt)
    && normalizedTimestamp(left.pausedAt) === normalizedTimestamp(right.pausedAt)
    && sameExercises(left, right, (a, b) => sameExercisePlan(a, b) && a.sets.length === b.sets.length
      && a.sets.every((set, index) => set.id === b.sets[index].id && sameSetContent(set, b.sets[index])));
}

export function sameWorkoutNonSetEdits(left: Session, right: Session): boolean {
  if (left === right) return true;
  return left.id === right.id && left.note === right.note
    && sameExercises(left, right, (a, b) => sameExercisePlan(a, b) && a.position === b.position && sameJson(a.progression, b.progression)
      && a.sets.length === b.sets.length && a.sets.every((set, index) => set.id === b.sets[index].id));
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
