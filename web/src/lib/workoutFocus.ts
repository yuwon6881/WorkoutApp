import type { Session } from '../types';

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

/** A workout opens on the first exercise with a set still to log, or the first one when all are done. */
export function firstOpenExercise(session: Session): number {
  const open = session.exercises.findIndex(exercise => exercise.sets.some(set => !set.done));
  return open >= 0 ? open : 0;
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

/**
 * The stamp of the exercise a page is showing, once its stored copy has been read again. A newer choice
 * brings its own; for the exercise already shown the stored stamp stands even when it is older, because
 * the server moves one ahead of its clock back to now.
 */
export function shownFocusAt(record: Pick<FocusRecordLike, 'activeIndex' | 'activeExerciseUpdatedAt'>, shownIndex: number, shownAt: string | null): string | null {
  const stored = record.activeExerciseUpdatedAt ?? null;
  return stored && (record.activeIndex === shownIndex || isNewerFocus(stored, shownAt)) ? stored : shownAt;
}

/**
 * Takes the server's answer to a focus this device sent. The server keeps the newest focus but moves
 * a stamp ahead of its own clock back to now, so its stamp can be older than the one sent: while the
 * record still holds the focus it sent, the answer replaces it, or this device would go on seeing its
 * own focus as newer and send it again on every live check. A focus chosen since sending gives way
 * only to a newer one. Mirrors `FocusPolicy.settleSent` on the watch.
 */
export function settleSentFocusOnRecord(
  record: FocusRecordLike,
  sent: { exerciseId: string; occurredAt: string },
  answer: { activeExerciseId: string | null; activeExerciseUpdatedAt: string | null }
): boolean {
  const { activeExerciseId, activeExerciseUpdatedAt } = answer;
  if (!activeExerciseId || !activeExerciseUpdatedAt) return false;
  const index = exerciseIndexById(record.draft, activeExerciseId);
  if (index < 0) return false;
  const stillSent = record.draft.exercises[record.activeIndex]?.id === sent.exerciseId
    && focusTimeMs(record.activeExerciseUpdatedAt) === focusTimeMs(sent.occurredAt);
  if (!stillSent && !isNewerFocus(activeExerciseUpdatedAt, record.activeExerciseUpdatedAt)) return false;
  if (record.activeIndex === index && record.activeExerciseUpdatedAt === activeExerciseUpdatedAt) return false;
  record.activeIndex = index;
  record.activeExerciseUpdatedAt = activeExerciseUpdatedAt;
  return true;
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
