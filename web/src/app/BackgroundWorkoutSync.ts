import { useCallback } from 'react';
import type { Session } from '../types';
import { useWorkoutDrainSchedule } from '../components/useWorkoutDrainSchedule';
import type { AppState } from './useApp';

/** A minimized offline-started workout still registers and replays when the app reconnects. */
export default function BackgroundWorkoutSync({ app, onFinished, onDetached, onFinishReview }: {
  app: AppState; onFinished: (session: Session) => void; onDetached: () => void; onFinishReview?: () => void;
}) {
  const { data, recovery, unconfirmed, online, queue, isAccountCurrent, setRecovery, setActiveWorkout, reload } = app;
  const drain = useCallback(async () => {
    if (!recovery || !isAccountCurrent(recovery.accountId)) return;
    const { drainWorkoutOutbox } = await import('../lib/workoutOutbox');
    if (!isAccountCurrent(recovery.accountId)) return;
    let baseline = data?.activeWorkout?.id === recovery.sessionId ? data.activeWorkout : recovery.serverSession;
    await drainWorkoutOutbox(recovery.accountId, recovery.sessionId, () => baseline, {
      onSaved: (saved, record) => {
        if (!isAccountCurrent(recovery.accountId)) return;
        if (baseline.templateId && !saved.templateId) onDetached();
        baseline = saved;
        setRecovery(record);
        setActiveWorkout(saved);
      },
      onFinished: async saved => {
        if (!isAccountCurrent(recovery.accountId)) return;
        setRecovery(null);
        setActiveWorkout(null);
        onFinished(saved);
        await reload();
      },
      onFinishReview: (saved, record) => {
        if (!isAccountCurrent(recovery.accountId)) return;
        baseline = saved;
        setRecovery(record);
        setActiveWorkout(saved);
        onFinishReview?.();
      },
      onConflict: record => { if (isAccountCurrent(recovery.accountId)) setRecovery(record); }
    });
  }, [data?.activeWorkout, recovery, isAccountCurrent, onDetached, onFinished, onFinishReview, setRecovery, setActiveWorkout, reload]);

  useWorkoutDrainSchedule({ online: online && !unconfirmed,
    recovery: recovery?.pendingStart !== undefined ? recovery : null, queue, drain });
  return null;
}
