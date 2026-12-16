import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { Preferences, Session } from '../types';
import { withAdoptedChanges } from '../lib/workoutLiveMerge';
import { sameWorkoutNonSetEdits } from '../lib/workoutRecoveryComparison';
import { getRecovery, startRecovery, type WorkoutRecoveryRecord } from '../lib/workoutRecovery';

export function useWorkoutRecoverySync(args: {
  accountId: string;
  session: Session;
  preferences: Preferences;
  recovery: WorkoutRecoveryRecord | null;
  activeIndex: number;
  serverSession: MutableRefObject<Session>;
  revision: MutableRefObject<number>;
  onRecoveryChange: (record: WorkoutRecoveryRecord | null) => void;
  setRecoveryConflict: (conflict: boolean) => void;
  setFinishIntentAt: (at: string | null) => void;
  setDraft: Dispatch<SetStateAction<Session>>;
  setActiveIndex: (index: number) => void;
  setLocalStatus: (status: string) => void;
}) {
  const {
    accountId, session, preferences, recovery, activeIndex, serverSession, revision,
    onRecoveryChange, setRecoveryConflict, setFinishIntentAt, setDraft, setActiveIndex, setLocalStatus
  } = args;
  const lastAppliedRecovery = useRef<WorkoutRecoveryRecord | null>(recovery);
  const reportRecovery = (record: WorkoutRecoveryRecord | null) => {
    lastAppliedRecovery.current = record;
    // Saving this page's edit may have taken in a set another device logged a moment before, which
    // the page had not shown yet.
    if (record && record.serverSession.revision > serverSession.current.revision) {
      serverSession.current = record.serverSession;
      revision.current = record.serverSession.revision;
      setDraft(current => withAdoptedChanges(current));
    }
    onRecoveryChange(record);
  };

  useEffect(() => {
    if (recovery) {
      lastAppliedRecovery.current = recovery;
      serverSession.current = recovery.serverSession;
      revision.current = recovery.serverSession.revision;
      setRecoveryConflict(recovery.conflict);
      const pendingFinish = recovery.operations.find(operation => operation.type === 'finish');
      setFinishIntentAt(pendingFinish?.type === 'finish' ? pendingFinish.finishedAt : null);
      setDraft(recovery.draft);
      setActiveIndex(recovery.activeIndex);
      return;
    }
    void startRecovery({
      accountId, displayName: '', sessionId: session.id, draft: session, serverSession: session,
      preferences, activeIndex
    }).then(async () => reportRecovery(await getRecovery(accountId)))
      .catch(() => setLocalStatus('This workout is not recoverable on this device.'));
  }, [accountId, session.id]);

  // Synchronize external recovery updates (e.g., watch/other-device edits or conflicts detected
  // by useApp on resume/reconnect) without overwriting in-progress local edits.
  useEffect(() => {
    if (!recovery || recovery.sessionId !== session.id || recovery === lastAppliedRecovery.current) return;
    lastAppliedRecovery.current = recovery;
    serverSession.current = recovery.serverSession;
    revision.current = recovery.serverSession.revision;
    setRecoveryConflict(recovery.conflict);
    const pendingFinish = recovery.operations.find(operation => operation.type === 'finish');
    setFinishIntentAt(pendingFinish?.type === 'finish' ? pendingFinish.finishedAt : null);
    // A set logged on another device joins the page around an entry still being typed here.
    setDraft(current => {
      const merged = withAdoptedChanges(current);
      if (recovery.operations.length > 0) return merged;
      return merged !== current && sameWorkoutNonSetEdits(merged, recovery.draft) ? merged : recovery.draft;
    });
  }, [recovery, session.id]);

  return reportRecovery;
}
