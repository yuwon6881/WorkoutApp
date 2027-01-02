import { useEffect, useRef } from 'react';
import type { Session } from '../types';
import type { AppState } from './useApp';

const VISIBLE_MS = 2_000;
const RETRY_MS = 10_000;
/// A workout nobody has touched on any device is asked about less often, to spare the battery.
const QUIET_AFTER_MS = 10 * 60_000;
const QUIET_VISIBLE_MS = 15_000;
const QUIET_SLOW_MS = 60_000;
const ABANDONED_AFTER_MS = 60 * 60_000;
/// A held request that ends is followed by the next one at once.
const NEXT_HOLD_MS = 50;
/// An answer sooner than this was not held: an edit of this device's own is landing, or something
/// between here and the server does not hold requests, which must not turn into asking without pause.
const EARLY_ANSWER_MS = 1_000;
const EARLY_RETRY_MS = 300;
const EARLY_RETRIES = 5;

type LiveApp = Pick<AppState, 'data' | 'recovery' | 'recoveryStore' | 'queue' | 'online' | 'unconfirmed' | 'signedOut' | 'loading'
  | 'reload' | 'setRecovery' | 'setActiveWorkout' | 'isAccountCurrent'>;

/// How long until the next look at the server, or null when nobody could see the answer. A hidden page
/// never asks: opening the app again asks at once, and behind the lock screen the Android app's own
/// follow (`WorkoutBackgroundSync.java`) keeps the notification level, so the page asking too would
/// only keep a second request open.
export function liveSyncDelay(visible: boolean, failed: boolean, quietMs = 0, earlyAnswers = 0): number | null {
  if (!visible) return null;
  if (quietMs >= ABANDONED_AFTER_MS) return QUIET_SLOW_MS;
  if (quietMs >= QUIET_AFTER_MS || earlyAnswers > EARLY_RETRIES) return QUIET_VISIBLE_MS;
  return failed ? RETRY_MS : VISIBLE_MS;
}

/// Whether the next look may be held by the server until something changes, rather than asked on a timer.
/// Not for a quiet workout: a request that is always waiting keeps the server running.
export function liveSyncHolds(visible: boolean, quietMs = 0): boolean {
  return visible && quietMs < QUIET_AFTER_MS;
}

/// How long after an answer to ask again while holding; null leaves it to the timer.
export function nextHoldDelay(failed: boolean, earlyAnswers: number): number | null {
  if (failed || earlyAnswers > EARLY_RETRIES) return null;
  return earlyAnswers > 0 ? EARLY_RETRY_MS : NEXT_HOLD_MS;
}

/// Keeps an open workout level with the other devices logging it: a set, rest or pause on the watch
/// shows here as soon as the server has it, and finishing there opens the summary here.
export function useLiveWorkoutSync(app: LiveApp, onFinished: (session: Session) => void | Promise<void>) {
  const latest = useRef({ app, onFinished });
  latest.current = { app, onFinished };
  const onEdit = useRef<(() => void) | null>(null);
  const { data, recovery, online, unconfirmed, signedOut } = app;
  const accountId = data?.account.id;
  const sessionId = data?.activeWorkout?.active ? data.activeWorkout.id : undefined;
  const enabled = Boolean(accountId && sessionId) && online && !unconfirmed && !signedOut
    && (!recovery || (recovery.sessionId === sessionId && !recovery.pendingStart && !recovery.conflict));

  useEffect(() => {
    if (!enabled || !accountId || !sessionId) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight: AbortController | null = null;
    let failed = false;
    let touchedAt = Date.now();
    let earlyAnswers = 0;
    let lastWakeAt = 0;
    const holds = () => liveSyncHolds(document.visibilityState === 'visible', Date.now() - touchedAt);

    const schedule = () => {
      clearTimeout(timer);
      if (abort.signal.aborted) return;
      const delay = (holds() ? nextHoldDelay(failed, earlyAnswers) : null)
        ?? liveSyncDelay(document.visibilityState === 'visible', failed, Date.now() - touchedAt, earlyAnswers);
      if (delay !== null) timer = setTimeout(() => void check(), delay);
    };
    const check = async () => {
      if (inFlight || abort.signal.aborted || document.visibilityState !== 'visible') return;
      const { app: before } = latest.current;
      const liveRecovery = before.recoveryStore.getSnapshot();
      const record = liveRecovery?.sessionId === sessionId ? liveRecovery : null;
      if (before.loading || before.queue.unsaved || record?.operations.length) {
        timer = setTimeout(() => void check(), VISIBLE_MS);
        return;
      }
      const hold = holds();
      const request = new AbortController();
      inFlight = request;
      try {
        // Only an open workout needs this code, so the app's first file does without it.
        const { checkLiveWorkout } = await import('../lib/liveWorkoutSync');
        if (request.signal.aborted) return;
        const startedAt = Date.now();
        const revision = record?.serverSession.revision ?? before.data?.activeWorkout?.revision ?? 0;
        const focusUpdatedAt = record?.activeExerciseUpdatedAt ?? before.data?.activeWorkout?.activeExerciseUpdatedAt ?? null;
        const change = await checkLiveWorkout({ accountId, sessionId, revision, focusUpdatedAt }, request.signal, hold);
        if (request.signal.aborted) return;
        const { app: current, onFinished: finish } = latest.current;
        if (!current.isAccountCurrent(accountId)) return;
        failed = false;
        if (change.kind !== 'none') touchedAt = Date.now();
        earlyAnswers = hold && change.kind === 'none' && Date.now() - startedAt < EARLY_ANSWER_MS ? earlyAnswers + 1 : 0;
        if (change.kind === 'changed') {
          current.setRecovery(change.recovery);
          if (!change.focusOnly) current.setActiveWorkout(change.session);
        } else if (change.kind === 'finished') await finish(change.session);
        else if (change.kind === 'reload') {
          // A full read that settles nothing must not repeat every two seconds.
          failed = true;
          await current.reload();
        }
      } catch {
        if (!request.signal.aborted) failed = true;
      } finally {
        // One let go by `wake` or on leaving has already been replaced.
        if (inFlight === request) {
          inFlight = null;
          schedule();
        }
      }
    };
    const wake = () => {
      const now = Date.now();
      touchedAt = now;
      // Coming back fires several events at once; leaving must not use up the next return's turn.
      if (document.visibilityState === 'visible') {
        if (now - lastWakeAt < 120) return;
        lastWakeAt = now;
      } else lastWakeAt = 0;
      earlyAnswers = 0;
      failed = false;
      // A request held from before the screen went off may be waiting on a connection that is gone.
      inFlight?.abort();
      inFlight = null;
      clearTimeout(timer);
      if (document.visibilityState === 'visible') void check();
      else schedule();
    };
    // Using the page, or an edit made here without touching it (the lock-screen Log set), ends a quiet spell.
    const touched = () => {
      const wasQuiet = Date.now() - touchedAt >= QUIET_AFTER_MS;
      touchedAt = Date.now();
      if (wasQuiet && document.visibilityState === 'visible') {
        clearTimeout(timer);
        void check();
      }
    };
    onEdit.current = touched;

    schedule();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('workout:resume', wake);
    window.addEventListener('pointerdown', touched, { passive: true });
    window.addEventListener('keydown', touched);
    return () => {
      abort.abort();
      inFlight?.abort();
      inFlight = null;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('workout:resume', wake);
      window.removeEventListener('pointerdown', touched);
      window.removeEventListener('keydown', touched);
      onEdit.current = null;
    };
  }, [enabled, accountId, sessionId]);

  const editedAt = recovery?.updatedAt;
  useEffect(() => { onEdit.current?.(); }, [editedAt]);
}
