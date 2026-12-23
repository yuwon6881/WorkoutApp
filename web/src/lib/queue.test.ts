import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { SaveQueue } from './queue';

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('the save pipeline', () => {
  it('keeps an in-flight request serialized across a reset and ignores its failure', async () => {
    const queue = new SaveQueue();
    let reject!: (error: Error) => void;
    let secondStarted = false;
    queue.push('old-account', () => new Promise<void>((_, fail) => { reject = fail; }));
    queue.clear();
    queue.push('new-account', async () => { secondStarted = true; });
    expect(secondStarted).toBe(false);
    reject(new ApiError('Old session expired.', 401));
    await queue.whenIdle();
    expect(secondStarted).toBe(true);
    expect(queue.current.state).toBe('saved');
  });

  it('keeps a failed offline write marked unsaved until explicitly reset', async () => {
    const queue = new SaveQueue();
    queue.push('preferences', async () => { throw new ApiError('Offline.', 0); });
    await settle();
    expect(queue.unsaved).toBe(true);
    queue.clear();
    expect(queue.unsaved).toBe(false);
  });

  it('asks before leaving only for writes that exist nowhere else', async () => {
    const queue = new SaveQueue();
    let finish!: () => void;
    queue.push('workout', () => new Promise<void>(resolve => { finish = resolve; }));
    expect([queue.unsaved, queue.losesOnLeave]).toEqual([true, false]);
    queue.push('preferences', async () => {});
    expect(queue.losesOnLeave).toBe(true);
    finish();
    await queue.whenIdle();
    expect(queue.losesOnLeave).toBe(false);

    queue.push('workout', async () => { throw new ApiError('Offline.', 0); });
    await settle();
    expect([queue.unsaved, queue.losesOnLeave]).toEqual([true, false]);
    queue.push('preferences', async () => { throw new ApiError('Offline.', 0); });
    await settle();
    expect(queue.losesOnLeave).toBe(true);
  });

  it('sends writes one at a time, in the order they were made', async () => {
    const queue = new SaveQueue();
    const order: string[] = [];
    let running = 0;
    const task = (name: string) => async () => {
      running++;
      expect(running).toBe(1);
      await settle();
      order.push(name);
      running--;
    };
    queue.push('a', task('a'));
    queue.push('b', task('b'));
    queue.push('c', task('c'));
    while (queue.unsaved) await settle();
    expect(order).toEqual(['a', 'b', 'c']);
  });

  it('replaces a queued write with the newest one for the same key', async () => {
    const queue = new SaveQueue();
    const sent: string[] = [];
    queue.push('block', async () => { await settle(); sent.push('first'); });
    queue.push('workout', async () => { sent.push('stale'); });
    queue.push('workout', async () => { sent.push('latest'); });
    while (queue.unsaved) await settle();
    // The in-flight task still completes; only the waiting duplicate is superseded.
    expect(sent).toEqual(['first', 'latest']);
  });

  it('reports saved once the queue empties', async () => {
    const queue = new SaveQueue();
    queue.push('a', async () => { await settle(); });
    expect(queue.current.state).toBe('saving');
    while (queue.unsaved) await settle();
    expect(queue.current.state).toBe('saved');
  });

  it('stops the pipeline on failure rather than saving work composed against rejected state', async () => {
    const queue = new SaveQueue();
    const sent: string[] = [];
    queue.push('a', async () => { throw new ApiError('This changed on another device.', 409); });
    queue.push('b', async () => { sent.push('b'); });
    await settle(); await settle();
    expect(sent).toEqual([]);
    expect(queue.current.state).toBe('failed');
    expect(queue.current.message).toContain('another device');
  });

  it('distinguishes being signed out and being offline from an ordinary failure', async () => {
    const signedOut = new SaveQueue();
    signedOut.push('a', async () => { throw new ApiError('Session expired.', 401); });
    await settle(); await settle();
    expect(signedOut.current.state).toBe('signed-out');

    const offline = new SaveQueue();
    offline.push('a', async () => { throw new ApiError('No connection.', 0); });
    await settle(); await settle();
    expect(offline.current.state).toBe('offline');
  });

  it('knows while work has not reached the server', async () => {
    const queue = new SaveQueue();
    expect(queue.unsaved).toBe(false);
    queue.push('a', async () => { await settle(); });
    expect(queue.unsaved).toBe(true);
    while (queue.unsaved) await settle();
    expect(queue.unsaved).toBe(false);
  });

  it('waits for an in-flight write before allowing completion', async () => {
    const queue = new SaveQueue();
    let release!: () => void;
    queue.push('workout', () => new Promise<void>(resolve => { release = resolve; }));
    let finished = false;
    const waiting = queue.whenIdle().then(() => { finished = true; });
    await settle();
    expect(finished).toBe(false);
    release();
    await waiting;
    expect(finished).toBe(true);
  });

  it('rejects completion when an earlier save failed', async () => {
    const queue = new SaveQueue();
    queue.push('workout', async () => { throw new ApiError('The connection dropped.', 0); });
    await settle();
    await expect(queue.whenIdle()).rejects.toMatchObject({ offline: true });
  });

  it('notifies subscribers of the current state', async () => {
    const queue = new SaveQueue();
    const states: string[] = [];
    const stop = queue.subscribe(status => states.push(status.state));
    queue.push('a', async () => { await settle(); });
    while (queue.unsaved) await settle();
    stop();
    expect(states[0]).toBe('idle');
    expect(states).toContain('saving');
    expect(states.at(-1)).toBe('saved');
  });
  it('knows whether a write with a key is waiting or in flight', async () => {
    const queue = new SaveQueue();
    let release!: () => void;
    queue.push('preferences', () => new Promise<void>(resolve => { release = resolve; }));
    queue.push('workout', async () => { await settle(); });
    expect(queue.pending('preferences')).toBe(true);
    expect(queue.pending('workout')).toBe(true);
    release();
    await settle();
    expect(queue.pending('preferences')).toBe(false);
    while (queue.unsaved) await settle();
    expect(queue.pending('workout')).toBe(false);
  });

  it('forgets a write a failure dropped', async () => {
    const queue = new SaveQueue();
    queue.push('workout', async () => { throw new ApiError('Rejected.', 409); });
    queue.push('preferences', async () => undefined);
    await settle(); await settle();
    expect(queue.current.state).toBe('failed');
    expect(queue.pending('preferences')).toBe(false);
  });

  it('does not mark a failed preference save as saved when an unrelated workout write succeeds', async () => {
    const queue = new SaveQueue();
    queue.push('preferences', async () => { throw new ApiError('Offline', 0); });
    await settle();
    queue.push('workout', async () => undefined);
    await settle();
    expect(queue.unsaved).toBe(true);
    await expect(queue.whenIdle()).rejects.toMatchObject({ offline: true });
    queue.dismissFailure('preferences');
    expect(queue.unsaved).toBe(false);
  });
});
