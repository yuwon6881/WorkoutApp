import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { Session } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { drainWorkoutOutbox } from '../lib/workoutOutbox';
import { withServerFlags } from '../lib/workoutDraft';
import { withAdoptedChanges } from '../lib/workoutLiveMerge';

type Options = {
  accountId: string; sessionId: string; online: boolean; recoveryConflict: boolean;
  serverSession: MutableRefObject<Session>; revision: MutableRefObject<number>;
  onSaved: (session: Session) => void; onFinish: (session: Session) => void;
  onRecoveryChange: (record: WorkoutRecoveryRecord | null) => void;
  onFinishReview?: (session: Session) => void;
  onConflict?: (record: WorkoutRecoveryRecord) => void;
  setDraft: Dispatch<SetStateAction<Session>>;
  setFinishIntentAt: (at: string | null) => void;
  setBusy: (busy: boolean) => void; setConfirm: (value: null) => void;
  setError: (message: string) => void; setLocalStatus: (message: string) => void;
  setRecoveryConflict: (conflict: boolean) => void;
};

export function useWorkoutDrain(options: Options) {
  const { accountId, sessionId, online, recoveryConflict, serverSession, revision, onSaved, onFinish,
    onRecoveryChange, onFinishReview, onConflict, setDraft, setFinishIntentAt, setBusy, setConfirm, setError, setLocalStatus, setRecoveryConflict } = options;
  return useCallback(async () => {
    if (!online || recoveryConflict) return;
    await drainWorkoutOutbox(accountId, sessionId, () => serverSession.current, {
      onSaved: (saved, nextRecovery) => {
        const savedSeparately = Boolean(serverSession.current.templateId && !saved.templateId && nextRecovery?.pendingStart === false);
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
        if (savedSeparately) setError('The plan changed on another device. This workout will be saved separately.');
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
  }, [accountId, sessionId, online, recoveryConflict, onSaved, onFinish, onRecoveryChange, onFinishReview, onConflict]);
}
