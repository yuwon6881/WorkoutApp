import type { Session } from '../types';
import { prefetchView } from '../app/lazyViews';
import { withFinishedSetTimers } from '../lib/finishedSetTimers';
import { buildOptimisticFinishedSession, type FinishOptions } from '../lib/optimisticFinish';
import { haptic } from '../lib/platform';
import type { SaveQueue } from '../lib/queue';
import { restTimer } from '../lib/restTimer';
import { clearStopwatches } from '../lib/setStopwatch';
import { finishBlocker } from '../lib/training';
import { validateSessionDraft } from '../lib/validation';
import { workoutEventIso } from '../lib/workoutDraft';
import { enqueueFinish, enqueueSave, type WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { whileSaving } from '../lib/savingDraft';
import type { FinishPlanUpdate } from './useFinishPlanUpdate';
import type { useWorkoutOnlineFallback } from './useWorkoutOnlineFallback';

type WorkoutConfirm = 'finish' | 'discard' | 'restore' | null;

/// Finishing a workout: the finish is recorded on the device first (with any program update it
/// carries), then the completion modal opens immediately while sync finishes in the background.
/// Without local recovery the request goes straight to the server before opening the modal.
export function useWorkoutFinish({
  accountId,
  draft,
  activeIndex,
  online,
  recovery,
  recoveryConflict,
  planUpdate,
  onlineFallback,
  cancelPendingDrain,
  onFinish,
  onRecoveryChange,
  setBusy,
  setConfirm,
  setError,
  setFinishIntentAt,
  setLocalStatus
}: {
  accountId: string;
  draft: Session;
  activeIndex: number;
  online: boolean;
  queue?: SaveQueue;
  recovery: WorkoutRecoveryRecord | null;
  recoveryConflict: boolean;
  planUpdate: FinishPlanUpdate;
  onlineFallback: ReturnType<typeof useWorkoutOnlineFallback>;
  drain?: () => Promise<void>;
  cancelPendingDrain?: () => void;
  onFinish: (session: Session, options?: FinishOptions) => void;
  onRecoveryChange: (record: WorkoutRecoveryRecord | null) => void;
  setBusy: (busy: boolean) => void;
  setConfirm: (confirm: WorkoutConfirm) => void;
  setError: (message: string) => void;
  setFinishIntentAt: (finishedAt: string) => void;
  setLocalStatus: (status: string) => void;
}) {
  function refuse(message: string) {
    haptic('warning');
    setError(message);
  }

  function requestFinish() {
    const blocker = finishBlocker(draft);
    if (blocker) { refuse(blocker); return; }
    prefetchView('sessionDetail');
    prefetchView('backgroundWorkoutSync');
    setConfirm('finish');
  }

  async function finish() {
    let finishingDraft = withFinishedSetTimers(draft);
    const validationError = validateSessionDraft(finishingDraft);
    if (validationError) { refuse(validationError); return; }
    const blocker = finishBlocker(finishingDraft);
    if (blocker) { refuse(blocker); return; }
    if (recoveryConflict) { refuse('Resolve the workout version conflict before finishing.'); return; }
    setBusy(true);
    try {
      // The program update travels with the finish operation and commits atomically.
      if (!(await planUpdate.apply())) { setBusy(false); return; }
      finishingDraft = withFinishedSetTimers(finishingDraft);
      const finishedAt = workoutEventIso(finishingDraft);
      if (!recovery) {
        if (!online) throw new Error('This browser cannot save the workout locally. Reconnect before finishing.');
        setLocalStatus('Device recovery is unavailable. Finishing directly with the server…');
        const saved = await onlineFallback.finish(finishingDraft, planUpdate.input);
        haptic('success');
        onFinish(saved);
        return;
      }
      const lastDraft = finishingDraft;
      const withFinish = await whileSaving(lastDraft, async () => {
        await enqueueSave(accountId, lastDraft, { activeIndex });
        return enqueueFinish(accountId, finishedAt, lastDraft, planUpdate.input);
      });
      clearStopwatches();
      cancelPendingDrain?.();
      onRecoveryChange(withFinish);
      setFinishIntentAt(finishedAt);
      haptic('success');
      setLocalStatus(`Finished on this device at ${new Date(finishedAt).toLocaleTimeString()}. Waiting to sync.`);
      restTimer.skip();
      setBusy(false);
      setConfirm(null);
      onFinish(buildOptimisticFinishedSession(finishingDraft, finishedAt), { optimistic: true });
    } catch (failure) {
      refuse(failure instanceof Error ? failure.message : 'Could not save this workout.');
      setBusy(false);
      setConfirm(null);
    }
  }

  return { finish, requestFinish };
}
