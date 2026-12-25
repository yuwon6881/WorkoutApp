import type { QueueStatus } from './queue';

const FIRST_RETRY_MS = 2_000;
const MAX_RETRY_MS = 60_000;

/// Sent when a request gets through after the server could not be reached (app/useConnection.ts).
export const SERVER_BACK = 'workout:server-back';

/// What the finished-workout summary says about a finish still on this device: waiting for a
/// connection, retrying a request the server failed to take, or refused and needing the workout
/// opened. Null while a connected save is simply under way.
export type FinishSync = { kind: 'waiting' } | { kind: 'retrying' } | { kind: 'failed'; message: string };

/// Whether the write the queue stopped on can be sent again unchanged: a lost connection, a
/// timeout, a rate limit or a server error. A refusal (validation, conflict, a start the server
/// will not take) would only be refused again, and signing out is handled by the shell.
export function retryableFailure(status: QueueStatus): boolean {
  if (status.state === 'offline') return true;
  if (status.state !== 'failed') return false;
  const code = status.status;
  return code === undefined || code === 408 || code === 429 || code >= 500;
}

/// Exponential backoff from two seconds to a minute, jittered into the upper half so devices
/// that lost the server together do not return together.
export function syncRetryDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.max(0, attempt));
  return Math.round(ceiling / 2 + random() * ceiling / 2);
}

export function finishSyncState(connected: boolean, status: QueueStatus, needsReview = false): FinishSync | null {
  if (!connected || status.state === 'offline' || status.state === 'signed-out') return { kind: 'waiting' };
  if (needsReview) return { kind: 'failed', message: 'Changed on another device. Open it to choose which version to keep.' };
  if (status.state !== 'failed') return null;
  return retryableFailure(status) ? { kind: 'retrying' } : { kind: 'failed', message: status.message };
}

type RetryQueue = { subscribe: (listener: (status: QueueStatus) => void) => () => void };

/// Re-sends background workout work after the queue stops on a retryable failure. Nothing else
/// re-arms it: the drain schedule follows the stored record and the connection, and neither
/// changes when a request merely fails. Retries back off, and go at once when the page regains
/// focus, the browser reports the connection back, or another request finds the server again.
/// Returns a function that stops watching.
export function watchSyncRetry(queue: RetryQueue, retry: () => void, options: { random?: () => number } = {}): () => void {
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const fire = () => {
    if (timer === null) return;
    clearTimer();
    attempt++;
    retry();
  };
  const unsubscribe = queue.subscribe(status => {
    if (retryableFailure(status)) {
      if (timer === null) timer = setTimeout(fire, syncRetryDelay(attempt, options.random));
      return;
    }
    clearTimer();
    // A request on its way keeps the backoff; one that landed resets it.
    if (status.state === 'saved' || status.state === 'idle') attempt = 0;
  });
  const fireWhenVisible = () => { if (document.visibilityState === 'visible') fire(); };
  window.addEventListener('online', fire);
  window.addEventListener('focus', fire);
  window.addEventListener(SERVER_BACK, fire);
  document.addEventListener('visibilitychange', fireWhenVisible);
  return () => {
    clearTimer();
    unsubscribe();
    window.removeEventListener('online', fire);
    window.removeEventListener('focus', fire);
    window.removeEventListener(SERVER_BACK, fire);
    document.removeEventListener('visibilitychange', fireWhenVisible);
  };
}
