import { useEffect, useRef } from 'react';
import { restoredProvenance, type FillProvenance } from '../lib/fillProvenance';
import { saveFillProvenance, type WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import type { Session } from '../types';

/// What the logger filled into each later set, what it copied, and what the lifter typed, so a typed
/// value is never overwritten. The log is picked up from the workout's device recovery when the
/// workout opens and saved back with each draft change, so a restart keeps the difference.
export function useFillProvenance(accountId: string, sessionId: string, recovery: WorkoutRecoveryRecord | null, draft: Session) {
  const storageReady = recovery?.sessionId === sessionId;
  const log = useRef<FillProvenance | null>(null);
  if (log.current === null) {
    const setIds = new Set(draft.exercises.flatMap(exercise => exercise.sets.map(set => set.id)));
    log.current = restoredProvenance(storageReady ? recovery?.fills : undefined, setIds);
  }

  useEffect(() => {
    if (!storageReady || !draft.active || !log.current) return;
    // Best effort: losing it only means a restored fill reads as typed, which is the safe side.
    void saveFillProvenance(accountId, sessionId, log.current).catch(() => undefined);
  }, [draft, accountId, sessionId, storageReady]);

  return log as { current: FillProvenance };
}
