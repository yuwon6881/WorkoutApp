import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { RestAction, RestMutationInput, Session, SessionRest } from '../types';
import { hasNativeWorkoutStore, onNativeRestAction } from '../lib/platform';
import { restTimer, type RestState } from '../lib/restTimer';
import { whenIdle } from '../lib/whenIdle';
import { workoutEventIso } from '../lib/workoutDraft';
import { toServerTime } from '../lib/serverClock';
import { catchUpRestForNativeActions, committedRestState, hasNativeRestActions, importNativeRestActions } from '../lib/nativeRestImport';
import { enqueueRest, type WorkoutRecoveryRecord } from '../lib/workoutRecovery';

export function useWorkoutRest({
  accountId,
  draft,
  revision,
  online,
  paused,
  finishIntentAt,
  recoveryConflict,
  recovery,
  defaultRestSeconds,
  onRecoveryChange,
  saveDirect,
  onError
}: {
  accountId: string;
  draft: Session;
  revision: { current: number };
  online: boolean;
  paused: boolean;
  finishIntentAt: string | null;
  recoveryConflict: boolean;
  recovery: WorkoutRecoveryRecord | null;
  defaultRestSeconds: number;
  onRecoveryChange: (record: WorkoutRecoveryRecord | null) => void;
  saveDirect: (mutation: RestMutationInput) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [rest, setRest] = useState<RestState>(restTimer.current);
  const tapsWaiting = useRef(false);

  useEffect(() => {
    restTimer.setWorkoutVisible(true);
    const unsubscribe = restTimer.subscribe(setRest);
    // A rest the watch started while this screen was still opening was set before anyone listened.
    setRest(restTimer.current);
    // Once the workout has opened and nothing else is going on, so no set has to wait for it.
    let forget = () => {};
    const opened = window.setTimeout(() => { forget = whenIdle(() => restTimer.prepareSound()); }, 1500);
    return () => {
      window.clearTimeout(opened);
      forget();
      unsubscribe();
      restTimer.setWorkoutVisible(false);
    };
  }, []);

  async function handleRestMutate(action: RestAction, seconds?: number) {
    if (paused || finishIntentAt || recoveryConflict) return;
    // Drain notification taps before an ordinary edit replaces their generation.
    if (hasNativeWorkoutStore()) {
      try { await recoverNativeActions(true); }
      catch (failure) { onError(failure instanceof Error ? failure.message : 'Notification changes could not be recovered.'); return; }
    }
    const gen = crypto.randomUUID();
    const occurredAt = workoutEventIso(draft);
    let mutation: RestMutationInput;
    let nextRestState: SessionRest | null = null;

    if (action === 'start') {
      const s = seconds ?? defaultRestSeconds;
      restTimer.primeRestSound();
      restTimer.start(s, gen);
      const deadlineUtc = new Date(toServerTime(restTimer.current.endsAt)).toISOString();
      mutation = { revision: revision.current, action: 'start', seconds: s, generation: gen, occurredAt };
      nextRestState = {
        generation: gen,
        status: 'running',
        deadlineUtc,
        pausedRemainingMs: null,
        durationMs: s * 1000,
        originDeviceId: null
      };
    } else if (action === 'extend' || action === 'shorten') {
      const s = seconds ?? 15;
      if (action === 'extend') {
        restTimer.primeRestSound();
        restTimer.extend(s, gen);
      } else {
        restTimer.shorten(s, gen);
      }
      mutation = { revision: revision.current, action, seconds: s, generation: gen, occurredAt };
      const current = restTimer.current;
      const isResting = current.endsAt > Date.now() || current.pausedRemainingMs > 0;
      nextRestState = isResting ? {
        generation: current.generation,
        status: current.endsAt === 0 ? 'paused' : 'running',
        deadlineUtc: current.endsAt > 0 ? new Date(toServerTime(current.endsAt)).toISOString() : null,
        pausedRemainingMs: current.pausedRemainingMs > 0 ? current.pausedRemainingMs : null,
        durationMs: current.totalSeconds * 1000,
        originDeviceId: null
      } : null;
    } else if (action === 'skip') {
      restTimer.skip();
      mutation = { revision: revision.current, action: 'skip', generation: gen, occurredAt };
      nextRestState = null;
    } else {
      return;
    }

    try {
      const saved = await restTimer.whileSaving(async () => {
        if (recovery) return enqueueRest(accountId, draft.id, mutation, draft, nextRestState);
        await saveDirect(mutation);
        return null;
      });
      if (saved) onRecoveryChange(saved);
    } catch (failure) {
      onError(failure instanceof Error ? failure.message : 'This rest change could not be saved.');
    }
  }

  // The Android notification's −30 s, +30 s, and Skip already changed the rest on the device; they
  // go through the same path as the rest bar so the server and the watch hear about them too.
  // A change made on a rest this page has since replaced is dropped rather than applied to the new one.
  const applyNativeRestActions = useEffectEvent(async () => {
    try { await recoverNativeActions(); }
    catch (failure) {
      onError(failure instanceof Error ? failure.message : 'Notification changes remain on this device. Reopen the workout to retry.');
    }
  });

  /// `replacing` is for a rest change made in the app: it is the newer choice, so a tap whose rest is still
  /// unknown gives way to it instead of holding it up.
  async function recoverNativeActions(replacing = false) {
    // Nearly always there is no tap to take, and one read says so: the countdown then moves at once
    // instead of after the whole record has been read and the write lock has come free.
    if (!await hasNativeRestActions(accountId, draft.id)) { tapsWaiting.current = false; return; }
    const { record, waiting } = await catchUpRestForNativeActions(accountId, draft.id);
    if (record) onRecoveryChange(record);
    tapsWaiting.current = waiting && !replacing;
    if (tapsWaiting.current) return;
    const committed = await importNativeRestActions(accountId, draft.id);
    if (!committed) return;
    onRecoveryChange(committed);
    restTimer.adoptCommittedRest(accountId, draft.id, committedRestState(committed.rest));
  }

  useEffect(() => {
    if (!hasNativeWorkoutStore()) return;
    const take = () => { void applyNativeRestActions(); };
    take();
    const stopListening = onNativeRestAction(take);
    window.addEventListener('workout:resume', take);
    return () => {
      stopListening();
      window.removeEventListener('workout:resume', take);
    };
  }, [accountId, draft.id, !!recovery, recoveryConflict]);

  // A tap left waiting is taken up once the rest it was made on may have arrived.
  useEffect(() => {
    if (online && tapsWaiting.current) void applyNativeRestActions();
  }, [online, recovery?.rest?.generation, recovery?.serverSession.rest?.generation]);

  return { rest, handleRestMutate };
}
