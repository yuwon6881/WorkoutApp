import type { Session } from '../types';
import { ApiError, api } from '../lib/api';
import type { SaveQueue } from '../lib/queue';
import { sameWorkoutEdits } from '../lib/workoutRecoveryComparison';
import { adoptServerSession, type WorkoutRecoveryRecord } from '../lib/workoutRecovery';

export type PendingExerciseListWrite = { intent: string; revision: number; id: string };

/// Swaps and restores go straight to the server: they need its catalog, swap rules and the plan
/// snapshot taken when the workout started. Edits still waiting on this device are sent first, so
/// each request reads the latest revision, and the result becomes the device recovery copy.
export function useWorkoutExerciseList({
  accountId,
  draft,
  online,
  finishIntentAt,
  queue,
  revision,
  serverSession,
  retry,
  drain,
  setDraft,
  onSaved,
  onRecoveryChange,
  setBusy,
  setError,
  onPending
}: {
  accountId: string;
  draft: Session;
  online: boolean;
  finishIntentAt: string | null;
  queue: SaveQueue;
  revision: { current: number };
  serverSession: { current: Session };
  retry: { current: PendingExerciseListWrite | null };
  drain: () => Promise<void>;
  setDraft: (session: Session) => void;
  onSaved: (session: Session) => void;
  onRecoveryChange: (record: WorkoutRecoveryRecord | null) => void;
  setBusy: (busy: boolean) => void;
  setError: (message: string) => void;
  /** What is happening while the server answers, in words; empty once it is over. */
  onPending?: (message: string) => void;
}) {
  /// The page can hold an older revision than the server (a watch, another device, or a notification
  /// moved it while the recovery copy was read). Only retry if the saved exercise and note edits are
  /// still the ones this page saw. Conflicts with actual workout edits need the lifter's review.
  async function sendCurrent(request: (revision: number, idempotencyId: string) => Promise<Session>, attempt: PendingExerciseListWrite) {
    const sent = attempt.revision;
    try { return await request(sent, attempt.id); }
    catch (failure) {
      if (!(failure instanceof ApiError) || !failure.conflict) throw failure;
      const latest = await api.getWorkout(draft.id).catch(() => null);
      if (!latest?.active || latest.revision === sent || !sameWorkoutEdits(latest, serverSession.current)) throw failure;
      attempt.revision = latest.revision;
      return await request(attempt.revision, attempt.id);
    }
  }

  async function changeExerciseList(
    key: string, intent: string, pending: string, request: (revision: number, idempotencyId: string) => Promise<Session>, failureMessage: string
  ) {
    if (!online || finishIntentAt) { setError('Connect before changing the exercise list.'); return; }
    setBusy(true); setError(''); onPending?.(pending);
    try {
      queue.push(key, async () => {
        await drain();
        const identity = JSON.stringify([accountId, draft.id, key, intent]);
        const attempt = retry.current?.intent === identity ? retry.current :
          { intent: identity, revision: revision.current, id: crypto.randomUUID() };
        retry.current = attempt;
        let saved: Session;
        try {
          saved = await sendCurrent(request, attempt);
        } catch (failure) {
          if (failure instanceof ApiError && failure.status > 0 && failure.status < 500 && failure.status !== 408)
            retry.current = null;
          throw failure;
        }
        retry.current = null;
        revision.current = saved.revision; serverSession.current = saved; setDraft(saved); onSaved(saved);
        // Without device recovery (a private window) the server copy is all there is.
        const record = await adoptServerSession(accountId, saved).catch(() => null);
        if (record) onRecoveryChange(record);
      });
      await queue.whenIdle();
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : failureMessage);
    } finally { setBusy(false); onPending?.(''); }
  }

  return {
    /// `removeLoggedSets` are the logged sets the lifter was shown and agreed to lose with the swap.
    swapExercise: (sessionExerciseId: string, replacementExerciseId: string | null, replacementName: string, removeLoggedSets: string[] = []) =>
      changeExerciseList(`workout-swap-${sessionExerciseId}`, JSON.stringify([replacementExerciseId, replacementName, removeLoggedSets]), `Swapping to ${replacementName}…`, (current, idempotencyId) => api.substituteSessionExercise(draft.id, {
        sessionExerciseId, replacementExerciseId, replacementName, revision: current, idempotencyId, ...(removeLoggedSets.length ? { removeLoggedSets } : {})
      }), 'Could not swap this exercise.'),
    restoreExercise: (sessionExerciseId: string) =>
      changeExerciseList(`workout-restore-${sessionExerciseId}`, '', 'Restoring this exercise…', (current, idempotencyId) => api.restoreSessionExercise(draft.id, {
        sessionExerciseId, revision: current, idempotencyId
      }), 'Could not restore this exercise.'),
    restoreWorkout: () =>
      changeExerciseList('workout-restore', '', 'Restoring the program defaults…', (current, idempotencyId) => api.restoreWorkout(draft.id, {
        revision: current, idempotencyId
      }), 'Could not restore the program defaults.')
  };
}
