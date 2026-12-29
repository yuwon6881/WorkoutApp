import { useCallback } from 'react';
import type { Session } from '../types';
import type { FinishOptions } from '../lib/optimisticFinish';
import { planChange, type PlanChange } from '../lib/planChange';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { useWorkoutDrainSchedule } from '../components/useWorkoutDrainSchedule';
import type { AppState } from './useApp';
import { useBackgroundSyncRetry } from './useBackgroundSyncRetry';

/** A minimized offline-started or optimistically finished workout still registers and replays in the background. */
export default function BackgroundWorkoutSync({ app, onFinished, onPlanChange, onFinishReview, onConflict }: {
  app: AppState;
  onFinished: (session: Session, options?: FinishOptions) => void | Promise<void>;
  onPlanChange: (change: PlanChange, saved: Session) => void;
  onFinishReview?: (session: Session) => void;
  onConflict?: (record: WorkoutRecoveryRecord) => void;
}) {
  const { data, recovery, unconfirmed, offline, queue, isAccountCurrent, setRecovery, setActiveWorkout } = app;
  const finishPending = Boolean(recovery?.operations.some(operation => operation.type === 'finish'));
  const syncable = recovery && (recovery.pendingStart !== undefined || recovery.operations.length > 0) ? recovery : null;
  const drain = useCallback(async () => {
    if (!recovery || !isAccountCurrent(recovery.accountId)) return;
    const { drainWorkoutOutbox } = await import('../lib/workoutOutbox');
    if (!isAccountCurrent(recovery.accountId)) return;
    let baseline = data?.activeWorkout?.id === recovery.sessionId ? data.activeWorkout : recovery.serverSession;
    await drainWorkoutOutbox(recovery.accountId, recovery.sessionId, () => baseline, {
      onSaved: (saved, record) => {
        if (!isAccountCurrent(recovery.accountId)) return;
        const change = planChange(baseline, saved, record);
        if (change) onPlanChange(change, saved);
        baseline = saved;
        setRecovery(record);
        if (!record?.operations.some(operation => operation.type === 'finish')) setActiveWorkout(saved);
      },
      onFollowed: (remote, record) => {
        if (!isAccountCurrent(recovery.accountId)) return;
        baseline = remote;
        setRecovery(record);
        setActiveWorkout(remote);
      },
      onFinished: async saved => {
        if (!isAccountCurrent(recovery.accountId)) return;
        setRecovery(null);
        setActiveWorkout(null);
        await onFinished(saved, { background: true });
      },
      onFinishReview: (saved, record) => {
        if (!isAccountCurrent(recovery.accountId)) return;
        baseline = saved;
        setRecovery(record);
        setActiveWorkout(saved);
        onFinishReview?.(saved);
      },
      onConflict: record => {
        if (!isAccountCurrent(recovery.accountId)) return;
        setRecovery(record);
        onConflict?.(record);
      }
    });
  }, [data?.activeWorkout, recovery, isAccountCurrent, onPlanChange, onFinished, onFinishReview, onConflict, setRecovery, setActiveWorkout]);

  const connected = !offline && !unconfirmed;
  useWorkoutDrainSchedule({ online: connected, recovery: syncable, queue, drain, immediate: finishPending });
  useBackgroundSyncRetry({ queue, enabled: connected && syncable !== null && !syncable.conflict, retry: () => queue.push('workout', drain) });
  return null;
}
