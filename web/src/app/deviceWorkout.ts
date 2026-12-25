import type { Bootstrap, Session } from '../types';
import { buildOptimisticFinishedSession } from '../lib/optimisticFinish';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';

type DeviceWorkout = {
  /** The copy on this device, when it belongs to the account on screen. */
  saved: Session | null;
  /** What the workout sheet shows. */
  session: Session | null;
  /** The workout still being trained, which every Start and Resume continues. */
  open: Session | null;
  /** Finished here and not yet on the server: over for the lifter, so nothing resumes it or counts its time. */
  finished: Session | null;
};

/// Reads the server's open workout and the copy saved on this device as one answer.
export function deviceWorkout(data: Bootstrap | null, recovery: WorkoutRecoveryRecord | null, reviewing: boolean): DeviceWorkout {
  const saved = recovery && (!data || data.account.id === recovery.accountId) ? recovery.draft : null;
  const onServer = data?.activeWorkout ?? null;
  const session = saved && (reviewing || !onServer?.active || onServer.id === saved.id) ? saved : onServer;
  const finish = recovery && session !== null && session === saved
    ? recovery.operations.find(operation => operation.type === 'finish') : undefined;
  return {
    saved, session,
    open: session?.active && !finish ? session : null,
    finished: saved && finish ? buildOptimisticFinishedSession(saved, finish.finishedAt) : null
  };
}
