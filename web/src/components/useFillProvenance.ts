import { useEffect, useRef } from 'react';
import { restoredProvenance, type FillProvenance } from '../lib/fillProvenance';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { keepFillsWithEdits, saveFillProvenance } from '../lib/workoutRecoveryBeside';
import type { Session } from '../types';

const QUIET_MS = 600;

/// What the logger filled into each later set, what it copied, and what the lifter typed, so a typed
/// value is never overwritten. The log is picked up from the workout's device recovery when the
/// workout opens and written back inside each edit's own save, so a restart keeps the difference; what
/// changes it without an edit, such as another device's sets, is saved once things are quiet.
export function useFillProvenance(accountId: string, sessionId: string, recovery: WorkoutRecoveryRecord | null, draft: Session) {
  const storageReady = recovery?.sessionId === sessionId;
  const log = useRef<FillProvenance | null>(null);
  if (log.current === null) {
    const setIds = new Set(draft.exercises.flatMap(exercise => exercise.sets.map(set => set.id)));
    log.current = restoredProvenance(storageReady ? recovery?.fills : undefined, setIds);
  }

  useEffect(() => keepFillsWithEdits(sessionId, () => log.current), [sessionId]);
  const latest = useRef<() => void>(() => undefined);
  latest.current = () => {
    if (!storageReady || !draft.active || !log.current) return;
    const setIds = new Set(draft.exercises.flatMap(exercise => exercise.sets.map(set => set.id)));
    // Best effort: losing it only means a restored fill reads as typed, which is the safe side.
    void saveFillProvenance(accountId, sessionId, log.current, setIds).catch(() => undefined);
  };
  useEffect(() => {
    const timer = window.setTimeout(() => latest.current(), QUIET_MS);
    return () => window.clearTimeout(timer);
  }, [draft, accountId, sessionId, storageReady]);
  // A workout put away before that saves what is left at once.
  useEffect(() => () => latest.current(), []);

  return log as { current: FillProvenance };
}
