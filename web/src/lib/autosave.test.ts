import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutosave, type AutosaveState } from './autosave';

function setup(save: (value: number) => Promise<void>, isSaved?: (value: number) => boolean) {
  const states: AutosaveState[] = [];
  return { states, autosave: createAutosave<number>({ save, isSaved, onState: state => states.push(state), delay: 600 }) };
}

describe('autosave', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('saves only the last of a burst of changes', async () => {
    const save = vi.fn(async () => {});
    const { autosave, states } = setup(save);
    autosave.push(1);
    await vi.advanceTimersByTimeAsync(300);
    autosave.push(2);
    await vi.advanceTimersByTimeAsync(599);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save.mock.calls).toEqual([[2]]);
    expect(states).toEqual(['saving', 'saved']);
  });

  it('never has two saves in flight, and sends the newest value next', async () => {
    const finish: (() => void)[] = [];
    const save = vi.fn((_value: number) => new Promise<void>(resolve => finish.push(resolve)));
    const { autosave, states } = setup(save);
    autosave.push(1);
    await vi.advanceTimersByTimeAsync(600);
    autosave.push(2);
    autosave.push(3);
    await vi.advanceTimersByTimeAsync(600);
    expect(save.mock.calls).toEqual([[1]]);
    finish[0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(save.mock.calls).toEqual([[1], [3]]);
    finish[1]();
    await vi.advanceTimersByTimeAsync(0);
    expect(states).toEqual(['saving', 'saving', 'saved']);
  });

  it('sends a waiting value at once when flushed, and nothing when there is none', async () => {
    const save = vi.fn(async () => {});
    const { autosave } = setup(save);
    await autosave.flush();
    expect(save).not.toHaveBeenCalled();
    autosave.push(4);
    await autosave.flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(save.mock.calls).toEqual([[4]]);
  });

  it('keeps a failed value for a retry', async () => {
    const save = vi.fn(async (_value: number) => {}).mockRejectedValueOnce(new Error('offline'));
    const { autosave, states } = setup(save);
    autosave.push(5);
    await vi.advanceTimersByTimeAsync(600);
    expect(states).toEqual(['saving', 'failed']);
    await autosave.retry();
    expect(save.mock.calls).toEqual([[5], [5]]);
    expect(states.at(-1)).toBe('saved');
  });

  it('drops a discarded value', async () => {
    const save = vi.fn(async () => {});
    const { autosave } = setup(save);
    autosave.push(6);
    autosave.discard();
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).not.toHaveBeenCalled();
  });

  it('never sends what is already saved', async () => {
    const save = vi.fn(async () => {});
    const { autosave, states } = setup(save, value => value === 1);
    autosave.push(2);
    autosave.push(1);
    await vi.advanceTimersByTimeAsync(600);
    expect(save).not.toHaveBeenCalled();
    expect(states).toEqual(['idle']);
  });

  it('holds a tried choice until it is flushed, and drops one that is taken back', async () => {
    const save = vi.fn(async () => {});
    const { autosave, states } = setup(save, value => value === 1);
    autosave.hold(2);
    autosave.hold(3);
    autosave.hold(1);
    await autosave.settle();
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
    expect(states).toEqual(['held', 'held', 'idle']);
    autosave.hold(3);
    await autosave.flush();
    expect(save.mock.calls).toEqual([[3]]);
    expect(states.at(-1)).toBe('saved');
  });

  it('replaces a held choice with the value set after it', async () => {
    const save = vi.fn(async () => {});
    const { autosave } = setup(save);
    autosave.hold(2);
    autosave.push(5);
    await vi.advanceTimersByTimeAsync(600);
    expect(save.mock.calls).toEqual([[5]]);
  });

  it('keeps a choice held while an earlier value is still saving', async () => {
    const finish: (() => void)[] = [];
    const save = vi.fn((_value: number) => new Promise<void>(resolve => finish.push(resolve)));
    const { autosave, states } = setup(save);
    autosave.push(1);
    await vi.advanceTimersByTimeAsync(600);
    autosave.hold(2);
    finish[0]();
    await vi.advanceTimersByTimeAsync(5000);
    expect(save.mock.calls).toEqual([[1]]);
    expect(states.at(-1)).toBe('held');
    const left = autosave.flush();
    finish[1]();
    await left;
    expect(save.mock.calls).toEqual([[1], [2]]);
  });

  it('settles a flush only once a save in flight has ended', async () => {
    let finish = () => {};
    const { autosave } = setup(() => new Promise<void>(resolve => { finish = resolve; }));
    autosave.push(1);
    void autosave.flush();
    const settled = vi.fn();
    void autosave.flush().then(settled);
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).not.toHaveBeenCalled();
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toHaveBeenCalled();
  });
});
