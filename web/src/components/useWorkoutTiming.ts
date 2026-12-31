import type { Dispatch, SetStateAction } from 'react';
import type { Session } from '../types';
import { withAdjustedDuration, workoutEventIso } from '../lib/workoutDraft';
import { whileSaving } from '../lib/savingDraft';
import { enqueueDuration, enqueueTiming, isStorageFailure, type WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { pauseStopwatches, resumeStopwatches } from '../lib/setStopwatch';
import { restTimer } from '../lib/restTimer';
import { toDeviceTime } from '../lib/serverClock';

export function useWorkoutTiming(args: {
  accountId: string;
  draft: Session;
  online: boolean;
  busy: boolean;
  finishIntentAt: string | null;
  recoveryConflict: boolean;
  recovery: WorkoutRecoveryRecord | null;
  onlineFallback: {
    sendTiming: (kind: 'pause' | 'resume', occurredAt: string) => Promise<void>;
    adjustDuration: (durationSeconds: number, occurredAt: string) => Promise<void>;
  };
  setDraft: Dispatch<SetStateAction<Session>>;
  reportRecovery: (record: WorkoutRecoveryRecord | null) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string) => void;
  setLocalStatus: (status: string) => void;
}) {
  const {
    accountId, draft, online, busy, finishIntentAt, recoveryConflict, recovery,
    onlineFallback, setDraft, reportRecovery, setBusy, setError, setLocalStatus
  } = args;

  async function togglePause() {
    if (busy || finishIntentAt || recoveryConflict) return;
    const kind = draft.pausedAt ? 'resume' : 'pause';
    const occurredAt = workoutEventIso(draft);
    const next = kind === 'resume'
      ? { ...draft, pausedAt: null, pausedSeconds: (draft.pausedSeconds ?? 0) + Math.max(0, Math.round((Date.parse(occurredAt) - Date.parse(draft.pausedAt!)) / 1000)) }
      : { ...draft, pausedAt: occurredAt };
    setBusy(true);
    try {
      if (!recovery) {
        setLocalStatus('Device recovery is unavailable. Saving pause timing directly…');
        await onlineFallback.sendTiming(kind, occurredAt);
        return;
      }
      const record = await whileSaving(next, () => enqueueTiming(accountId, kind, occurredAt, next));
      if (kind === 'pause') pauseStopwatches(toDeviceTime(Date.parse(occurredAt))); else resumeStopwatches(toDeviceTime(Date.parse(occurredAt)));
      setDraft(next);
      if (kind === 'pause') restTimer.pause(); else restTimer.resume();
      reportRecovery(record);
      setLocalStatus(online ? 'Pause timing saved on this device. Syncing…' : 'Pause timing saved on this device. Waiting for a connection.');
    } catch (failure) {
      if (online && isStorageFailure(failure)) {
        setBusy(false);
        await onlineFallback.sendTiming(kind, occurredAt);
        return;
      }
      setError(failure instanceof Error ? failure.message : 'Could not save pause timing on this device.');
    } finally { setBusy(false); }
  }

  /// The clock shows the new time at once and is put back, with the reason, if it cannot be stored.
  async function adjustDuration(durationSeconds: number): Promise<void> {
    if (busy || finishIntentAt || recoveryConflict) return;
    const occurredAt = workoutEventIso(draft);
    const next = withAdjustedDuration(draft, durationSeconds, occurredAt);
    setBusy(true);
    try {
      if (!recovery) {
        setLocalStatus('Device recovery is unavailable. Saving duration directly…');
        await onlineFallback.adjustDuration(durationSeconds, occurredAt);
        return;
      }
      setDraft(next);
      const record = await whileSaving(next, () => enqueueDuration(accountId, durationSeconds, occurredAt, next));
      reportRecovery(record);
      setLocalStatus(online ? 'Duration saved on this device. Syncing…' : 'Duration saved on this device. Waiting for a connection.');
      setError('');
    } catch (failure) {
      setDraft(current => current === next ? draft : current);
      if (online && isStorageFailure(failure)) {
        setBusy(false);
        await onlineFallback.adjustDuration(durationSeconds, occurredAt);
        return;
      }
      setError(failure instanceof Error ? failure.message : 'Could not save workout duration on this device.');
    } finally { setBusy(false); }
  }

  return { togglePause, adjustDuration };
}
