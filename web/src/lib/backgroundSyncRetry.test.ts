import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { SaveQueue } from './queue';
import { finishSyncState, retryableFailure, syncRetryDelay, watchSyncRetry } from './backgroundSyncRetry';

describe('retryableFailure', () => {
  it('retries a lost connection, timeouts, rate limits and server errors, never a refusal', () => {
    expect(retryableFailure({ state: 'offline', message: '', pending: 0 })).toBe(true);
    expect(retryableFailure({ state: 'failed', message: '', pending: 0 })).toBe(true);
    expect(retryableFailure({ state: 'failed', message: '', pending: 0, status: 503 })).toBe(true);
    expect(retryableFailure({ state: 'failed', message: '', pending: 0, status: 429 })).toBe(true);
    expect(retryableFailure({ state: 'failed', message: '', pending: 0, status: 408 })).toBe(true);
    expect(retryableFailure({ state: 'failed', message: '', pending: 0, status: 400 })).toBe(false);
    expect(retryableFailure({ state: 'failed', message: '', pending: 0, status: 409 })).toBe(false);
    expect(retryableFailure({ state: 'signed-out', message: '', pending: 0, status: 401 })).toBe(false);
    expect(retryableFailure({ state: 'saved', message: '', pending: 0 })).toBe(false);
  });
});

describe('syncRetryDelay', () => {
  it('doubles from two seconds to a one-minute cap, jittered into the upper half', () => {
    expect(syncRetryDelay(0, () => 0)).toBe(1_000);
    expect(syncRetryDelay(0, () => 1)).toBe(2_000);
    expect(syncRetryDelay(3, () => 1)).toBe(16_000);
    expect(syncRetryDelay(20, () => 1)).toBe(60_000);
    expect(syncRetryDelay(20, () => 0)).toBe(30_000);
  });
});

describe('finishSyncState', () => {
  it('names waiting, retrying and refused finishes, and stays quiet while a connected save runs', () => {
    expect(finishSyncState(false, { state: 'saving', message: '', pending: 0 })).toEqual({ kind: 'waiting' });
    expect(finishSyncState(true, { state: 'offline', message: '', pending: 0 })).toEqual({ kind: 'waiting' });
    expect(finishSyncState(true, { state: 'saving', message: '', pending: 1 })).toBeNull();
    // Reopened with a finish still held for review: nothing is being sent, and it says so.
    expect(finishSyncState(true, { state: 'idle', message: '', pending: 0 }, true)).toMatchObject({ kind: 'failed' });
    expect(finishSyncState(true, { state: 'failed', message: 'Server busy', pending: 0, status: 503 }))
      .toEqual({ kind: 'retrying' });
    expect(finishSyncState(true, { state: 'failed', message: 'Invalid set', pending: 0, status: 400 }))
      .toEqual({ kind: 'failed', message: 'Invalid set' });
  });
});

describe('watchSyncRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('re-sends a finish the server failed to take, backing off until it lands', async () => {
    const queue = new SaveQueue();
    let calls = 0;
    const send = vi.fn(async () => {
      calls++;
      if (calls < 3) throw new ApiError('Service unavailable', 503);
    });
    const stop = watchSyncRetry(queue, () => queue.push('workout', send), { random: () => 1 });

    queue.push('workout', send);
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.current.state).toBe('failed');
    expect(send).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1_999);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(2);

    // The second failure waits twice as long.
    await vi.advanceTimersByTimeAsync(3_999);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(3);
    expect(queue.current.state).toBe('saved');

    // Nothing more is sent once it landed.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(send).toHaveBeenCalledTimes(3);
    stop();
  });

  it('retries at once when the page comes back, and never retries a refusal', async () => {
    const queue = new SaveQueue();
    const send = vi.fn(async () => { throw new ApiError('Gateway timeout', 504); });
    const retry = vi.fn(() => queue.push('workout', send));
    const stop = watchSyncRetry(queue, retry, { random: () => 1 });

    queue.push('workout', send);
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(retry).toHaveBeenCalledTimes(1);

    const refused = vi.fn(async () => { throw new ApiError('Invalid set', 400); });
    queue.clear();
    queue.push('workout', refused);
    await vi.advanceTimersByTimeAsync(0);
    retry.mockClear();
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(retry).not.toHaveBeenCalled();
    stop();
  });

  it('stops retrying once disposed', async () => {
    const queue = new SaveQueue();
    const retry = vi.fn();
    const stop = watchSyncRetry(queue, retry, { random: () => 1 });
    queue.push('workout', async () => { throw new ApiError('Service unavailable', 503); });
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    window.dispatchEvent(new Event('online'));
    expect(retry).not.toHaveBeenCalled();
  });
});
