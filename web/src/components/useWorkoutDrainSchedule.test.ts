import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveQueue } from '../lib/queue';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';

// A minimal React stand-in: refs persist and an effect reruns only when its dependencies change.
type Slot = { deps?: unknown[]; cleanup?: void | (() => void) };
const refs: { current: unknown }[] = [];
const effects: Slot[] = [];
let refCursor = 0;
let effectCursor = 0;
vi.mock('react', () => ({
  useRef: <T>(initial: T) => {
    const index = refCursor++;
    refs[index] ??= { current: initial };
    return refs[index] as { current: T };
  },
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
    const slot = effects[effectCursor++] ??= {};
    if (slot.deps && deps && deps.every((value, index) => Object.is(value, slot.deps![index]))) return;
    if (typeof slot.cleanup === 'function') slot.cleanup();
    slot.deps = deps;
    slot.cleanup = effect();
  }
}));

const { useWorkoutDrainSchedule } = await import('./useWorkoutDrainSchedule');

const recovery = {
  schemaVersion: 1, accountId: 'account', displayName: 'Lifter', sessionId: 'phone-offline',
  draft: {} as never, serverSession: {} as never, preferences: { unit: 'kg', theme: 'dark', restAlerts: false },
  activeIndex: 0, conflict: false, operations: [], pendingStart: true, updatedAt: '2026-12-06T08:00:00.000Z'
} as WorkoutRecoveryRecord;

function render(queue: SaveQueue, drain: () => Promise<void>, immediate = false) {
  refCursor = 0;
  effectCursor = 0;
  return useWorkoutDrainSchedule({ online: true, recovery, queue, drain, immediate });
}

beforeEach(() => {
  refs.length = 0;
  effects.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('document', { addEventListener: () => undefined, removeEventListener: () => undefined, visibilityState: 'visible' });
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('workout drain schedule', () => {
  it('sends a refused start once, however often the screen re-renders with new callbacks', () => {
    const push = vi.fn();
    const queue = { push } as unknown as SaveQueue;
    render(queue, async () => undefined);
    vi.advanceTimersByTime(1_000);
    for (let pass = 0; pass < 5; pass++) {
      render(queue, async () => undefined);
      vi.advanceTimersByTime(1_000);
    }

    expect(push).toHaveBeenCalledTimes(1);
  });

  it('runs the newest callback when the pause ends', async () => {
    const push = vi.fn();
    const queue = { push } as unknown as SaveQueue;
    const first = vi.fn(async () => undefined);
    const latest = vi.fn(async () => undefined);
    render(queue, first);
    render(queue, latest);
    vi.advanceTimersByTime(1_000);

    await push.mock.calls[0][1]();
    expect(latest).toHaveBeenCalled();
    expect(first).not.toHaveBeenCalled();
  });

  it('prevents both the timer and unmount flush from sending once cancelled', () => {
    const push = vi.fn();
    const queue = { push } as unknown as SaveQueue;
    const cancel = render(queue, async () => undefined);
    cancel();
    vi.advanceTimersByTime(5_000);
    for (const slot of effects) if (typeof slot.cleanup === 'function') slot.cleanup();

    expect(push).not.toHaveBeenCalled();
  });

  it('schedules immediately without debounce when requested for a pending finish', () => {
    const push = vi.fn();
    const queue = { push } as unknown as SaveQueue;
    render(queue, async () => undefined, true);
    vi.advanceTimersByTime(0);

    expect(push).toHaveBeenCalledTimes(1);
  });
});
