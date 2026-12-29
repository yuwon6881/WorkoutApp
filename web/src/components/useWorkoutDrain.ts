import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { Session } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { drainWorkoutOutbox } from '../lib/workoutOutbox';
import { planChange, planChangeNotice, type PlanChange } from '../lib/planChange';
import { withServerFlags } from '../lib/workoutDraft';
import { withAdoptedChanges } from '../lib/workoutLiveMerge';

export type WorkoutDrainOptions = {
  accountId: string; sessionId: string; online: boolean; recoveryConflict: boolean;
  serverSession: MutableRefObject<Session>; revision: MutableRefObject<number>;
  onSaved: (session: Session) => void; onFinish: (session: Session) => void;
  onRecoveryChange: (record: WorkoutRecoveryRecord | null) => void;
  onFinishReview?: (session: Session) => void;
  onConflict?: (record: WorkoutRecoveryRecord) => void;
  onPlanChange?: (change: PlanChange, saved: Session) => void;
  setDraft: Dispatch<SetStateAction<Session>>;
  setFinishIntentAt: (at: string | null) => void;
  setBusy: (busy: boolean) => void; setConfirm: (value: null) => void;
  setError: (message: string) => void; setLocalStatus: (message: string) => void;
  setRecoveryConflict: (conflict: boolean) => void;
};

export function useWorkoutDrain(options: WorkoutDrainOptions) {
  const { accountId, sessionId, online, recoveryConflict, serverSession, revision, onSaved, onFinish,
    onRecoveryChange, onFinishReview, onConflict, onPlanChange, setDraft, setFinishIntentAt, setBusy, setConfirm, setError, setLocalStatus, setRecoveryConflict } = options;
  return useCallback(async () => {
    if (!online || recoveryConflict) return;
    await drainWorkoutOutbox(accountId, sessionId, () => serverSession.current, {
      onSaved: (saved, nextRecovery) => {
        const change = nextRecovery?.pendingStart === false ? planChange(serverSession.current, saved, nextRecovery) : null;
        serverSession.current = saved;
        revision.current = saved.revision;
        onSaved(saved);
        setDraft(current => ({
          ...withServerFlags(withAdoptedChanges(current), saved),
          // Marks which server copy the draft has seen, so a later change elsewhere is merged once.
          revision: saved.revision,
          templateId: saved.templateId,
          programId: saved.programId,
          ...(!nextRecovery?.operations.length ? {
            startedAt: saved.startedAt,
            pausedAt: saved.pausedAt,
            pausedSeconds: saved.pausedSeconds
          } : {})
        }));
        onRecoveryChange(nextRecovery);
        if (change === 'ask') onPlanChange?.(change, saved);
        else if (change) setError(planChangeNotice[change]);
        setLocalStatus(nextRecovery?.operations.length ? 'Saving…' : 'Synced.');
      },
      onFollowed: (remote, nextRecovery) => {
        serverSession.current = remote;
        revision.current = remote.revision;
        onSaved(remote);
        const { startedAt, pausedAt, pausedSeconds } = nextRecovery.draft;
        setDraft(current => ({ ...withAdoptedChanges(current), startedAt, pausedAt, pausedSeconds }));
        onRecoveryChange(nextRecovery);
        if (nextRecovery.operations.length === 0) setLocalStatus('Synced.');
      },
      onFinished: session => {
        onRecoveryChange(null);
        onFinish(session);
      },
      onFinishReview: (saved, nextRecovery) => {
        serverSession.current = saved;
        revision.current = saved.revision;
        onSaved(saved);
        onRecoveryChange(nextRecovery);
        setFinishIntentAt(null);
        setBusy(false);
        setConfirm(null);
        setError('The program changed before finishing. Review the program changes again, or save just this workout.');
        setLocalStatus('Workout changes are saved. Finish needs review.');
        onFinishReview?.(saved);
      },
      onConflict: nextRecovery => {
        setRecoveryConflict(true);
        onRecoveryChange(nextRecovery);
        setError('This workout changed on another device. Your local copy is safe; choose which version to keep.');
        onConflict?.(nextRecovery);
      }
    });
  }, [accountId, sessionId, online, recoveryConflict, onSaved, onFinish, onRecoveryChange, onFinishReview, onConflict, onPlanChange]);
}
