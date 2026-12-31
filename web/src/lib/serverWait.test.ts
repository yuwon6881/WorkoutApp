import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTLED_MS, SLOW_ANSWER_MS, isWaitingForServer, replacingShown, subscribeServerWait } from './serverWait';

function pendingRead() {
  let answer!: () => void;
  let fail!: (reason: Error) => void;
  const read = new Promise<void>((resolve, reject) => { answer = resolve; fail = reject; });
  return { read, answer, fail };
}

describe('waiting for the server', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
    expect(isWaitingForServer()).toBe(false);
    vi.useRealTimers();
  });

  it('says nothing about a read answered quickly', async () => {
    const heard = vi.fn();
    const stop = subscribeServerWait(heard);
    const { read, answer } = pendingRead();
    void replacingShown(read);
    await vi.advanceTimersByTimeAsync(SLOW_ANSWER_MS - 1);
    answer();
    await vi.advanceTimersByTimeAsync(SLOW_ANSWER_MS * 2);
    expect(heard).not.toHaveBeenCalled();
    stop();
  });

  it('says it is waiting once the answer is slow, and stops once it is here', async () => {
    const { read, answer } = pendingRead();
    void replacingShown(read);
    await vi.advanceTimersByTimeAsync(SLOW_ANSWER_MS);
    expect(isWaitingForServer()).toBe(true);
    answer();
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
    expect(isWaitingForServer()).toBe(false);
  });

  it('stays through the short gap between one answer and the read it starts', async () => {
    const launch = pendingRead();
    const calendar = pendingRead();
    const heard = vi.fn();
    void replacingShown(launch.read);
    await vi.advanceTimersByTimeAsync(SLOW_ANSWER_MS);
    const stop = subscribeServerWait(heard);
    launch.answer();
    await vi.advanceTimersByTimeAsync(SETTLED_MS - 50);
    void replacingShown(calendar.read);
    await vi.advanceTimersByTimeAsync(SETTLED_MS * 4);
    expect(isWaitingForServer()).toBe(true);
    expect(heard).not.toHaveBeenCalled();
    calendar.answer();
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it('waits for every read under way, and a failed one still reaches its caller', async () => {
    const first = pendingRead();
    const second = pendingRead();
    const caught = replacingShown(first.read).catch((failure: Error) => failure.message);
    void replacingShown(second.read);
    await vi.advanceTimersByTimeAsync(SLOW_ANSWER_MS);
    first.fail(new Error('no answer'));
    await vi.advanceTimersByTimeAsync(SETTLED_MS * 2);
    expect(await caught).toBe('no answer');
    expect(isWaitingForServer()).toBe(true);
    second.answer();
  });
});
