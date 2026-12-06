import { ApiError, api } from '../lib/api';
import type { SaveQueue } from '../lib/queue';
import { restTimer } from '../lib/restTimer';
import { clearRecovery, withRecoveryLock, type WorkoutRecoveryRecord } from '../lib/workoutRecovery';

type DiscardOptions = {
  accountId: string;
  sessionId: string;
  connected: boolean;
  recovery: WorkoutRecoveryRecord | null;
  queue: SaveQueue;
  cancelPendingDrain?: () => void;
  onRecoveryChange: (record: WorkoutRecoveryRecord | null) => void;
  onDiscard: () => Promise<void> | void;
  setBusy: (busy: boolean) => void;
  setConfirm: (value: null) => void;
  setError: (message: string) => void;
};

/// Discards the open workout on the server and on this device.
export async function discardWorkout(options: DiscardOptions): Promise<void> {
  const { accountId, sessionId, connected, recovery, queue, cancelPendingDrain, onRecoveryChange, onDiscard, setBusy, setConfirm, setError } = options;
  // A workout started offline is discardable while its start waits or is refused (an expired saved
  // plan would otherwise be stuck); the server discard removes it if a lost reply already created it.
  if (!connected) {
    setError('Reconnect before discarding this workout. Your on-device recovery copy is still saved.');
    return;
  }
  setBusy(true);
  cancelPendingDrain?.();
  try {
    if (recovery?.pendingStart) {
      await queue.whenIdle().catch(() => undefined);
      queue.dismissFailure('workout');
    } else {
      await queue.whenIdle();
    }
    // Serialize with drainWorkoutOutbox so a delayed timer or another tab cannot register the
    // prepared workout on the server after this discard runs.
    const cleared = await withRecoveryLock(accountId, sessionId, async () => {
      cancelPendingDrain?.();
      try {
        await api.discardWorkout(sessionId);
      } catch (failure) {
        if (!(failure instanceof ApiError && failure.status === 404)) throw failure;
      }
      restTimer.skip();
      const removed = await clearRecovery(accountId, sessionId);
      if (recovery?.pendingStart) queue.dismissFailure('workout');
      return removed;
    });
    if (cleared) onRecoveryChange(null);
    await onDiscard();
  } catch (failure) {
    setError(failure instanceof ApiError ? failure.message : 'Could not discard this workout.');
    setBusy(false);
    setConfirm(null);
  }
}
