import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import type { Preferences, Session } from '../types';
import { ApiError } from '../lib/api';
import { applyOnlineDuration, applyOnlineTiming, FinishPlanReviewError, finishOnlineWithoutRecovery } from '../lib/workoutOutbox';
import { workoutEventIso } from '../lib/workoutDraft';
import { clearRecovery, getRecovery, reconcileDirectTiming, sameWorkoutEdits } from '../lib/workoutRecovery';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import type { SaveQueue } from '../lib/queue';
import { restTimer } from '../lib/restTimer';
import { clearStopwatches, pauseStopwatches, resumeStopwatches } from '../lib/setStopwatch';
import { toDeviceTime } from '../lib/serverClock';

type TimingIntent = { sessionId: string; kind: 'pause' | 'resume'; occurredAt: string; mutationId: string };
type DurationIntent = { sessionId: string; durationSeconds: number; occurredAt: string; mutationId: string };
type FinishIntent = { sessionId: string; draft: Session; revision: number; finishedAt: string; saveMutationId: string; finishMutationId: string; planUpdate?: import('../lib/finishPlanContract').FinishPlanUpdateInput };

/// Direct requests are a last resort when IndexedDB is unavailable. Stable identities protect
/// retries in the current page, while the UI must not claim they survive closing the page.
export function useWorkoutOnlineFallback(args: {
  sessionId: string;
  accountId: string;
  online: boolean;
  queue: SaveQueue;
  preferences: Preferences;
  recovery: WorkoutRecoveryRecord | null;
  revision: MutableRefObject<number>;
  serverSession: MutableRefObject<Session>;
  onSaved: (session: Session) => void;
  onRecoveryChange: (record: WorkoutRecoveryRecord | null) => void;
  setDraft: (session: Session) => void;
  setBusy: (busy: boolean) => void;
  setError: (error: string) => void;
  setLocalStatus: (status: string) => void;
}) {
  const timingIntent = useRef<TimingIntent | null>(null);
  const durationIntent = useRef<DurationIntent | null>(null);
  const finishIntent = useRef<FinishIntent | null>(null);
  useEffect(() => { timingIntent.current = null; durationIntent.current = null; finishIntent.current = null; }, [args.sessionId]);

  const sendTiming = useCallback(async (kind: 'pause' | 'resume', occurredAt: string) => {
    if (!args.online) throw new Error('This browser cannot save the workout locally. Reconnect before changing pause timing.');
    let intent = timingIntent.current;
    if (intent && (intent.sessionId !== args.sessionId || intent.kind !== kind))
      throw new Error('A timing request needs confirmation. Retry it before making another timing change.');
    intent ??= { sessionId: args.sessionId, kind, occurredAt, mutationId: crypto.randomUUID() };
    timingIntent.current = intent;
    args.setBusy(true);
    try {
      const local = args.recovery ?? await getRecovery(args.accountId).catch(() => null);
      if (local?.conflict || local?.operations.length)
        throw new Error('Pending workout changes must sync or be reviewed before pause timing can be sent directly. Your local changes remain saved.');
      await args.queue.whenIdle();
      const saved = await applyOnlineTiming(args.sessionId, kind, args.revision.current, intent.mutationId, intent.occurredAt);
      args.serverSession.current = saved;
      args.revision.current = saved.revision;
      if (kind === 'pause') pauseStopwatches(toDeviceTime(Date.parse(intent.occurredAt))); else resumeStopwatches(toDeviceTime(Date.parse(intent.occurredAt)));
      args.setDraft(saved);
      args.onSaved(saved);
      args.onRecoveryChange(await reconcileDirectTiming(args.accountId, saved, args.preferences).catch(() => null));
      if (kind === 'pause') restTimer.pause(); else restTimer.resume();
      timingIntent.current = null;
      args.setLocalStatus('Pause timing saved to the server. Device recovery is unavailable on this browser.');
      args.setError('');
    } catch (failure) {
      if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 408 && failure.status !== 429) {
        timingIntent.current = null;
      }
      throw failure;
    } finally { args.setBusy(false); }
  }, [args]);

  const finish = useCallback(async (draft: Session, planUpdate?: import('../lib/finishPlanContract').FinishPlanUpdateInput) => {
    if (!args.online) throw new Error('This browser cannot save the workout locally. Reconnect before finishing.');
    const local = args.recovery ?? await getRecovery(args.accountId).catch(() => null);
    if (local?.conflict || local?.operations.length)
      throw new Error('Pending workout changes must sync or be reviewed before finishing directly. Your local changes remain saved.');
    let intent = finishIntent.current;
    if (intent && (!sameWorkoutEdits(intent.draft, draft) || JSON.stringify(intent.planUpdate) !== JSON.stringify(planUpdate)))
      throw new Error('The workout changed after a finish request. Retry the original finish or reload from the server.');
    intent ??= {
      sessionId: args.sessionId, draft, revision: args.revision.current, finishedAt: workoutEventIso(draft),
      saveMutationId: crypto.randomUUID(), finishMutationId: crypto.randomUUID(), planUpdate
    };
    finishIntent.current = intent;
    args.setLocalStatus('Device recovery is unavailable. Finishing directly with the server…');
    await args.queue.whenIdle();
    let saved: Session;
    try {
      saved = await finishOnlineWithoutRecovery(intent.draft, intent.revision, intent.saveMutationId, intent.finishMutationId, intent.finishedAt, intent.planUpdate);
    } catch (failure) {
      if (failure instanceof FinishPlanReviewError) {
        finishIntent.current = null;
        args.serverSession.current = failure.session; args.revision.current = failure.session.revision;
        args.onSaved(failure.session);
      } else if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 408 && failure.status !== 429) {
        finishIntent.current = null;
      }
      throw failure;
    }
    finishIntent.current = null;
    if (local) {
      if (await clearRecovery(args.accountId, args.sessionId).catch(() => true)) args.onRecoveryChange(null);
    }
    restTimer.skip();
    clearStopwatches();
    return saved;
  }, [args]);

  const adjustDuration = useCallback(async (durationSeconds: number, occurredAt: string) => {
    if (!args.online) throw new Error('This browser cannot save the workout locally. Reconnect before adjusting the duration.');
    let intent = durationIntent.current;
    if (intent && (intent.sessionId !== args.sessionId || intent.durationSeconds !== durationSeconds))
      intent = null;
    intent ??= { sessionId: args.sessionId, durationSeconds, occurredAt, mutationId: crypto.randomUUID() };
    durationIntent.current = intent;
    args.setBusy(true);
    try {
      const local = args.recovery ?? await getRecovery(args.accountId).catch(() => null);
      if (local?.conflict || local?.operations.length)
        throw new Error('Pending workout changes must sync or be reviewed before adjusting the duration directly. Your local changes remain saved.');
      await args.queue.whenIdle();
      const saved = await applyOnlineDuration(args.sessionId, intent.durationSeconds, args.revision.current, intent.mutationId, intent.occurredAt);
      args.serverSession.current = saved;
      args.revision.current = saved.revision;
      args.setDraft(saved);
      args.onSaved(saved);
      args.onRecoveryChange(await reconcileDirectTiming(args.accountId, saved, args.preferences).catch(() => null));
      durationIntent.current = null;
      args.setLocalStatus('Workout duration saved to the server. Device recovery is unavailable on this browser.');
      args.setError('');
    } catch (failure) {
      if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 408 && failure.status !== 429) {
        durationIntent.current = null;
      }
      throw failure;
    } finally { args.setBusy(false); }
  }, [args]);

  return { sendTiming, adjustDuration, finish, hasPendingFinish: () => finishIntent.current !== null };
}
