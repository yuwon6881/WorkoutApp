import type { Session } from '../types';
import { api } from './api';
import { takeRemoteChanges } from './workoutLiveMerge';
import { clearSettledRecovery, getRecovery, type WorkoutRecoveryRecord } from './workoutRecovery';

/// The open workout as this device last had it from the server.
export type LiveWorkout = { accountId: string; sessionId: string; revision: number };

export type LiveWorkoutChange =
  /// Nothing new, or this device is about to send an edit that will bring the change back itself.
  | { kind: 'none' }
  | { kind: 'changed'; session: Session; recovery: WorkoutRecoveryRecord }
  | { kind: 'finished'; session: Session }
  /// Discarded, replaced, or changed in a way only a full read can settle.
  | { kind: 'reload' };

/// Asks the server whether another device (usually the watch) moved the open workout on, and
/// takes the workout that comes back when it did. With `hold` the server answers the moment that happens
/// instead of at once. Failures throw, so the caller can wait before asking again.
export async function checkLiveWorkout(live: LiveWorkout, signal?: AbortSignal, hold?: boolean): Promise<LiveWorkoutChange> {
  const version = await api.activeWorkoutVersion(signal, { sessionId: live.sessionId, sinceRevision: live.revision, hold });
  const sameWorkout = version.id === live.sessionId;
  if (sameWorkout && (version.revision ?? 0) <= live.revision) return { kind: 'none' };

  const held = await getRecovery(live.accountId);
  // An edit made here during the wait also moves the workout on, and is already on this screen.
  if (sameWorkout && held?.sessionId === live.sessionId && (version.revision ?? 0) <= held.serverSession.revision) return { kind: 'none' };
  if (held?.sessionId === live.sessionId && (held.operations.length > 0 || held.conflict)) return { kind: 'none' };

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
