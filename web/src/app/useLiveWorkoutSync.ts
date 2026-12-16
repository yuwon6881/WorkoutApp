import { useEffect, useRef } from 'react';
import type { Session } from '../types';
import { isNative } from '../lib/platform';
import type { AppState } from './useApp';

const VISIBLE_MS = 2_000;
/// The Android app keeps running behind the lock screen during a workout; a browser tab does not.
const HIDDEN_MS = 10_000;
const RETRY_MS = 10_000;
/// A workout nobody has touched on any device is asked about less often, to spare the battery.
const QUIET_AFTER_MS = 10 * 60_000;
const QUIET_VISIBLE_MS = 15_000;
const QUIET_HIDDEN_MS = 60_000;
const ABANDONED_AFTER_MS = 60 * 60_000;

type LiveApp = Pick<AppState, 'data' | 'recovery' | 'queue' | 'online' | 'unconfirmed' | 'signedOut' | 'loading'
  | 'reload' | 'setRecovery' | 'setActiveWorkout' | 'isAccountCurrent'>;

/// How long until the next look at the server, or null when nobody could see the answer.
export function liveSyncDelay(visible: boolean, native: boolean, failed: boolean, quietMs = 0): number | null {
  const quiet = quietMs >= QUIET_AFTER_MS;
  const abandoned = quietMs >= ABANDONED_AFTER_MS;
  if (!visible) {
    // Opening the app again asks at once, so a forgotten workout need not keep the phone awake.
    if (!native || abandoned) return null;
    return quiet ? QUIET_HIDDEN_MS : HIDDEN_MS;
  }
  if (abandoned) return QUIET_HIDDEN_MS;
  if (quiet) return QUIET_VISIBLE_MS;
  return failed ? RETRY_MS : VISIBLE_MS;
}

/// Keeps an open workout level with the other devices logging it: a set, rest or pause on the watch
/// shows here within a couple of seconds, and finishing there opens the summary here.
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
    let checking = false;
    let failed = false;
    let touchedAt = Date.now();

    const schedule = () => {
      clearTimeout(timer);
      if (abort.signal.aborted) return;
      const delay = liveSyncDelay(document.visibilityState === 'visible', isNative(), failed, Date.now() - touchedAt);
      if (delay !== null) timer = setTimeout(() => void check(), delay);
    };
    const check = async () => {
      if (checking || abort.signal.aborted) return;
      const { app: before } = latest.current;
      const held = before.recovery?.sessionId === sessionId ? before.recovery : null;
      if (before.loading || before.queue.unsaved || held?.operations.length) { schedule(); return; }
      checking = true;
      try {
        const { checkLiveWorkout } = await import('../lib/liveWorkoutSync');
        const revision = held?.serverSession.revision ?? before.data?.activeWorkout?.revision ?? 0;
        const change = await checkLiveWorkout({ accountId, sessionId, revision }, abort.signal);
        const { app: current, onFinished: finish } = latest.current;
        if (abort.signal.aborted || !current.isAccountCurrent(accountId)) return;
        failed = false;
        if (change.kind !== 'none') touchedAt = Date.now();
        if (change.kind === 'changed') {
          current.setRecovery(change.recovery);
          current.setActiveWorkout(change.session);
        } else if (change.kind === 'finished') await finish(change.session);
        else if (change.kind === 'reload') {
          // A full read that settles nothing must not repeat every two seconds.
          failed = true;
          await current.reload();
        }
      } catch {
        failed = true;
      } finally {
        checking = false;
        schedule();
      }
    };
    const wake = () => {
      touchedAt = Date.now();
      if (document.visibilityState === 'visible') void check();
      else schedule();
    };
    // Using the page, or an edit made here without touching it (the lock-screen Log set), ends a quiet spell.
    const touched = () => {
      const wasQuiet = Date.now() - touchedAt >= QUIET_AFTER_MS;
      touchedAt = Date.now();
      if (wasQuiet) void check();
    };
    onEdit.current = touched;

    schedule();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('workout:resume', wake);
    window.addEventListener('pointerdown', touched, { passive: true });
    window.addEventListener('keydown', touched);
    return () => {
      abort.abort();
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
