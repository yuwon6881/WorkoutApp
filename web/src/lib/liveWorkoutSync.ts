import type { Session } from '../types';
import { api } from './api';
import { FOCUS_EPOCH, isNewerFocus } from './workoutFocus';
import { applyRemoteFocus, settleSentFocus, takeRemoteChanges } from './workoutLiveMerge';
import { clearSettledRecovery, getRecovery, type WorkoutRecoveryRecord } from './workoutRecovery';

/// The open workout as this device last had it from the server.
export type LiveWorkout = { accountId: string; sessionId: string; revision: number; focusUpdatedAt?: string | null };

export type LiveWorkoutChange =
  /// Nothing new, or this device is about to send an edit that will bring the change back itself.
  | { kind: 'none' }
  | { kind: 'changed'; session: Session; recovery: WorkoutRecoveryRecord; focusOnly?: boolean }
  | { kind: 'finished'; session: Session }
  /// Discarded, replaced, or changed in a way only a full read can settle.
  | { kind: 'reload' };

/// The focus the live check last sent, so it is sent once rather than on every check when the server
/// refuses it or the answer is lost.
let focusTried: string | null = null;

/// Asks the server whether another device (usually the watch) moved the open workout on, and
/// takes the workout that comes back when it did. With `hold` the server answers the moment that happens
/// instead of at once. Failures throw, so the caller can wait before asking again.
export async function checkLiveWorkout(live: LiveWorkout, signal?: AbortSignal, hold?: boolean): Promise<LiveWorkoutChange> {
  const sinceFocusAt = live.focusUpdatedAt ?? FOCUS_EPOCH;
  const version = await api.activeWorkoutVersion(signal, {
    sessionId: live.sessionId, sinceRevision: live.revision, sinceFocusAt, ...(hold !== undefined ? { hold } : {})
  });
  const sameWorkout = version.id === live.sessionId;
  const held = await getRecovery(live.accountId);
  const localRecord = held?.sessionId === live.sessionId ? held : null;
  const localFocusAt = localRecord?.activeExerciseUpdatedAt ?? live.focusUpdatedAt ?? null;

  if (sameWorkout && (version.revision ?? 0) <= live.revision) {
    if (version.activeExerciseId && version.activeExerciseUpdatedAt && isNewerFocus(version.activeExerciseUpdatedAt, localFocusAt)) {
      const updated = await applyRemoteFocus(live.accountId, live.sessionId, version.activeExerciseId, version.activeExerciseUpdatedAt);
      if (updated) return { kind: 'changed', session: updated.serverSession, recovery: updated, focusOnly: true };
    }
    if (localRecord && !localRecord.conflict && isNewerFocus(localRecord.activeExerciseUpdatedAt, version.activeExerciseUpdatedAt)) {
      const focused = localRecord.draft.exercises[localRecord.activeIndex];
      const sent = focused && localRecord.activeExerciseUpdatedAt
        ? { exerciseId: focused.id, occurredAt: localRecord.activeExerciseUpdatedAt } : null;
      const key = sent && `${live.sessionId}|${sent.exerciseId}|${sent.occurredAt}`;
      if (sent && key !== focusTried) {
        focusTried = key;
        const answer = await api.setWorkoutFocus(live.sessionId, sent).catch(() => null);
        const settled = answer && await settleSentFocus(live.accountId, live.sessionId, sent, answer);
        // Also when only the stamp moved: a page left holding one ahead of the server's clock would
        // ignore every exercise chosen on the watch until that moment had passed.
        if (settled) return { kind: 'changed', session: settled.serverSession, recovery: settled, focusOnly: true };
      }
    }
    return { kind: 'none' };
  }

  // An edit made here during the wait also moves the workout on, and is already on this screen.
  if (sameWorkout && localRecord && (version.revision ?? 0) <= localRecord.serverSession.revision) {
    if (version.activeExerciseId && version.activeExerciseUpdatedAt && isNewerFocus(version.activeExerciseUpdatedAt, localFocusAt)) {
      const updated = await applyRemoteFocus(live.accountId, live.sessionId, version.activeExerciseId, version.activeExerciseUpdatedAt);
      if (updated) return { kind: 'changed', session: updated.serverSession, recovery: updated, focusOnly: true };
    }
    return { kind: 'none' };
  }
  if (localRecord && (localRecord.operations.length > 0 || localRecord.conflict)) return { kind: 'none' };

  const session = version.session !== undefined
    ? version.session
    : await api.getWorkout(live.sessionId, signal).catch(failure => {
      if (failure?.status === 404) return null;
      throw failure;
    });
  if (!session) return { kind: 'reload' };
  if (!session.active) {
    // The other device finished it. What was typed here and never logged ends with the workout.
    const latest = await getRecovery(live.accountId);
    // An edit waiting to be sent keeps the copy; the server refuses it and the lifter reviews both.
    if (latest?.sessionId === live.sessionId && !await clearSettledRecovery(live.accountId, live.sessionId)) return { kind: 'none' };
    return { kind: 'finished', session };
  }
  const recovery = await takeRemoteChanges(live.accountId, session);
  if (recovery) return { kind: 'changed', session: recovery.serverSession, recovery };
  const latest = await getRecovery(live.accountId);
  return latest && latest.operations.length > 0 ? { kind: 'none' } : { kind: 'reload' };
}
