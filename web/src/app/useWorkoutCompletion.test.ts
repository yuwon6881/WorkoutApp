import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';

const cacheMock = vi.hoisted(() => ({ cacheSessionDetail: vi.fn() }));
vi.mock('../lib/sessionDetailLoad', () => ({ cacheSessionDetail: cacheMock.cacheSessionDetail }));

// Minimal React hook harness so state updates reflect immediately without a DOM renderer.
const states: unknown[] = [];
const refs: { current: unknown }[] = [];
let stateCursor = 0;
let refCursor = 0;
vi.mock('react', () => ({
  useState: <T>(initial: T | (() => T)) => {
    const index = stateCursor++;
    if (!(index in states)) states[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
    const setState = (next: T | ((prev: T) => T)) => {
      states[index] = typeof next === 'function' ? (next as (prev: T) => T)(states[index] as T) : next;
    };
    return [states[index] as T, setState] as const;
  },
  useRef: <T>(initial: T) => {
    const index = refCursor++;
    if (!(index in refs)) refs[index] = { current: initial };
    return refs[index] as { current: T };
  },
  useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn
}));

const { useWorkoutCompletion } = await import('./useWorkoutCompletion');

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'session-1',
    templateId: 'tpl-1',
    programId: null,
    name: 'Push Day',
    note: '',
    active: false,
    startedAt: '2026-12-12T06:00:00.000Z',
    finishedAt: '2026-12-12T06:45:00.000Z',
    revision: 3,
    exercises: [],
    volumeKg: 1000,
    completedSets: 4,
    warmupSets: 1,
    ...overrides
  };
}

function setup(overrides: { offline?: boolean; unconfirmed?: boolean; recoverySessionId?: string } = {}) {
  const queueClear = vi.fn();
  const app = {
    data: { account: { id: 'account-1' } } as never,
    offline: overrides.offline ?? false,
    unconfirmed: overrides.unconfirmed ?? false,
    recovery: overrides.recoverySessionId ? ({ sessionId: overrides.recoverySessionId } as never) : null,
    queue: { clear: queueClear } as never,
    setActiveWorkout: vi.fn(),
    setRecovery: vi.fn(),
    reloadAfterChange: vi.fn(async () => undefined)
  };
  const setTraining = vi.fn();
  const setReviewRecovery = vi.fn();
  const setToast = vi.fn();
  const markOpenedRecovery = vi.fn();

  const ctx = {
    app, queueClear, setTraining, setReviewRecovery, setToast, markOpenedRecovery,
    training: false,
    render: () => {
      stateCursor = 0;
      refCursor = 0;
      return useWorkoutCompletion({ app, training: ctx.training, setTraining, setReviewRecovery, setToast, markOpenedRecovery });
    }
  };
  return ctx;
}

describe('useWorkoutCompletion', () => {
  beforeEach(() => {
    states.length = 0;
    refs.length = 0;
    vi.clearAllMocks();
  });

  it('opens the completion modal immediately on optimistic finish without dumping on the home screen', async () => {
    const ctx = setup({ recoverySessionId: 'session-1' });
    const optimistic = makeSession({ prCount: 0 });

    await ctx.render().onWorkoutFinish(optimistic, { optimistic: true });
    const afterOptimistic = ctx.render();

    expect(ctx.setTraining).toHaveBeenCalledWith(false);
    expect(afterOptimistic.detail).toBe(optimistic);
    expect(afterOptimistic.finishedId).toBe('session-1');
    expect(ctx.markOpenedRecovery).toHaveBeenCalledWith('session-1');
    expect(ctx.app.setActiveWorkout).toHaveBeenCalledWith(null);
    // Durable recovery and queue stay intact until background sync confirms.
    expect(ctx.app.setRecovery).not.toHaveBeenCalled();
    expect(ctx.queueClear).not.toHaveBeenCalled();
    expect(ctx.app.reloadAfterChange).not.toHaveBeenCalled();
    expect(ctx.setToast).toHaveBeenCalledWith('Workout finished. Saving…');

    // A late intermediate save reply while finish is still syncing must not resurrect activeWorkout.
    ctx.app.setActiveWorkout.mockClear();
    afterOptimistic.onWorkoutSaved(makeSession({ active: true }));
    expect(ctx.app.setActiveWorkout).not.toHaveBeenCalled();

    // When background sync confirms, the open modal upgrades in place with authoritative PRs.
    const authoritative = makeSession({ revision: 4, prCount: 2 });
    await afterOptimistic.onWorkoutFinish(authoritative);
    const afterSync = ctx.render();

    expect(afterSync.detail).toBe(authoritative);
    expect(afterSync.finishedId).toBe('session-1');
    expect(cacheMock.cacheSessionDetail).toHaveBeenCalledWith(authoritative, 'account-1');
    expect(ctx.app.setRecovery).toHaveBeenCalledWith(null);
    expect(ctx.setToast).toHaveBeenCalledWith('Workout saved.');
    expect(ctx.app.reloadAfterChange).toHaveBeenCalledTimes(1);
  });

  it('keeps the completion modal closed if the user dismissed it before background sync finished', async () => {
    const ctx = setup({ recoverySessionId: 'session-1' });
    const optimistic = makeSession();

    await ctx.render().onWorkoutFinish(optimistic, { optimistic: true });
    ctx.render().closeDetail();
    expect(ctx.render().detail).toBeNull();

    const authoritative = makeSession({ revision: 4, prCount: 1 });
    await ctx.render().onWorkoutFinish(authoritative);

    expect(ctx.render().detail).toBeNull();
    expect(ctx.render().finishedId).toBeNull();
    expect(cacheMock.cacheSessionDetail).toHaveBeenCalledWith(authoritative, 'account-1');
    expect(ctx.app.reloadAfterChange).toHaveBeenCalledTimes(1);
  });

  it('opens the completion modal immediately when finishing offline, and leaves it to say so', async () => {
    const ctx = setup({ offline: true, recoverySessionId: 'session-1' });
    const optimistic = makeSession();

    await ctx.render().onWorkoutFinish(optimistic, { optimistic: true });
    const state = ctx.render();

    expect(ctx.setTraining).toHaveBeenCalledWith(false);
    expect(state.detail).toBe(optimistic);
    expect(state.finishedId).toBe('session-1');
    expect(ctx.setToast).not.toHaveBeenCalled();
  });

  it('confirms a finish made before the app was reopened without putting its summary over the page', async () => {
    const ctx = setup({ recoverySessionId: 'session-1' });
    await ctx.render().onWorkoutFinish(makeSession({ revision: 4 }), { background: true });
    const state = ctx.render();

    expect(state.detail).toBeNull();
    expect(state.finishedId).toBeNull();
    expect(ctx.setToast).toHaveBeenCalledWith('Workout saved.');
    expect(ctx.app.reloadAfterChange).toHaveBeenCalledTimes(1);
  });

  it('closes a reopened pending-finish workout and shows its summary once the server confirms', async () => {
    const ctx = setup({ offline: true, recoverySessionId: 'session-1' });
    await ctx.render().onWorkoutFinish(makeSession(), { optimistic: true });
    // The user closes the summary, then opens the workout again with View workout.
    ctx.render().closeDetail();
    ctx.training = true;
    ctx.setTraining.mockClear();

    const authoritative = makeSession({ revision: 4, prCount: 1 });
    await ctx.render().onWorkoutFinish(authoritative);
    const state = ctx.render();

    expect(ctx.setTraining).toHaveBeenCalledWith(false);
    expect(state.detail).toBe(authoritative);
    expect(state.finishedId).toBe('session-1');
  });

  it('dismisses the optimistic modal and reopens the workout if background sync needs review or hits a conflict', async () => {
    const ctx = setup({ recoverySessionId: 'session-1' });
    const optimistic = makeSession();

    await ctx.render().onWorkoutFinish(optimistic, { optimistic: true });
    ctx.render().onFinishInterrupted('session-1', 'Conflict detected.', { reviewRecovery: true });
    const afterInterrupt = ctx.render();

    expect(afterInterrupt.detail).toBeNull();
    expect(afterInterrupt.finishedId).toBeNull();
    expect(ctx.setReviewRecovery).toHaveBeenCalledWith(true);
    expect(ctx.setTraining).toHaveBeenLastCalledWith(true);
    expect(ctx.setToast).toHaveBeenCalledWith('Conflict detected.');
  });
});
