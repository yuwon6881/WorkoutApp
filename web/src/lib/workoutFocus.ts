import type { Session } from '../types';
import { firstOpenExercise } from './workoutLogging';

/** Sentinel timestamp sent to `/active/version` before either device has stamped a focus selection. */
export const FOCUS_EPOCH = '1970-01-01T00:00:00.000Z';

export type FocusRecordLike = {
  draft: Session;
  activeIndex: number;
  activeExerciseUpdatedAt?: string | null;
};

export function focusTimeMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isNewerFocus(candidateAt: string | null | undefined, currentAt: string | null | undefined): boolean {
  const next = focusTimeMs(candidateAt);
  return next > 0 && next > focusTimeMs(currentAt);
}

export function exerciseIndexById(session: Session, exerciseId: string | null | undefined): number {
  if (!exerciseId) return -1;
  return session.exercises.findIndex(exercise => exercise.id === exerciseId);
}

export function resolveSessionFocus(session: Session): { activeIndex: number; activeExerciseUpdatedAt: string | null } {
  const index = exerciseIndexById(session, session.activeExerciseId);
  if (index >= 0) return { activeIndex: index, activeExerciseUpdatedAt: session.activeExerciseUpdatedAt ?? null };
  return { activeIndex: firstOpenExercise(session), activeExerciseUpdatedAt: null };
}

export function initialActiveIndex(session: Session, recovery: FocusRecordLike | null): number {
  if (recovery && recovery.draft.id === session.id) {
    if (isNewerFocus(session.activeExerciseUpdatedAt, recovery.activeExerciseUpdatedAt)) {
      const remoteIndex = exerciseIndexById(recovery.draft, session.activeExerciseId);
      if (remoteIndex >= 0) return remoteIndex;
    }
    return recovery.activeIndex;
  }
  return resolveSessionFocus(session).activeIndex;
}

export function applyFocusToRecord(
  record: FocusRecordLike,
  activeExerciseId: string | null | undefined,
  activeExerciseUpdatedAt: string | null | undefined
): boolean {
  if (!activeExerciseId || !isNewerFocus(activeExerciseUpdatedAt, record.activeExerciseUpdatedAt)) return false;
  const index = exerciseIndexById(record.draft, activeExerciseId);
  if (index < 0) return false;
  record.activeIndex = index;
  record.activeExerciseUpdatedAt = activeExerciseUpdatedAt ?? null;
  return true;
}
