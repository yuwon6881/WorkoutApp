import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import type { FinishPlanUpdate } from './useFinishPlanUpdate';

const mocks = vi.hoisted(() => ({
  haptic: vi.fn(),
  finishBlocker: vi.fn((): string | null => null),
  validateSessionDraft: vi.fn((): string | null => null),
  enqueueSave: vi.fn(async () => ({})),
  enqueueFinish: vi.fn(async () => ({ operations: [{ type: 'finish' }] })),
  prefetchView: vi.fn()
}));

vi.mock('../lib/platform', () => ({ haptic: mocks.haptic }));
vi.mock('../lib/training', () => ({ finishBlocker: mocks.finishBlocker }));
vi.mock('../lib/validation', () => ({ validateSessionDraft: mocks.validateSessionDraft }));
vi.mock('../lib/finishedSetTimers', () => ({ withFinishedSetTimers: (draft: Session) => draft }));
vi.mock('../lib/setStopwatch', () => ({ clearStopwatches: vi.fn() }));
vi.mock('../lib/restTimer', () => ({ restTimer: { skip: vi.fn() } }));
vi.mock('../lib/workoutRecovery', () => ({ enqueueSave: mocks.enqueueSave, enqueueFinish: mocks.enqueueFinish }));
vi.mock('../app/lazyViews', () => ({ prefetchView: mocks.prefetchView }));

const { useWorkoutFinish } = await import('./useWorkoutFinish');

function setup(overrides: {
  online?: boolean;
  recoveryConflict?: boolean;
  recovery?: WorkoutRecoveryRecord | null;
  whenIdle?: () => Promise<void>;
  onlineFallbackFinish?: () => Promise<Session>;
} = {}) {
  const calls = {
    setError: vi.fn(),
    setConfirm: vi.fn(),
    setBusy: vi.fn(),
    setFinishIntentAt: vi.fn(),
    onFinish: vi.fn(),
    cancelPendingDrain: vi.fn(),
    queuePush: vi.fn(),
    drain: vi.fn(async () => undefined)
  };
  const finishing = useWorkoutFinish({
    accountId: 'account-1',
    draft: {
      id: 'session-1', name: 'Push', active: true, startedAt: '2026-12-12T06:00:00.000Z', finishedAt: null,
      revision: 1, note: '', templateId: null, programId: null, volumeKg: null, completedSets: 0, warmupSets: 0,
      exercises: [{
        id: 'ex-1', exerciseId: 'bench', name: 'Bench', position: 0, note: '', prescription: [], sequenceGroup: '',
        substitutions: [], progression: null, loadModel: 'external',
        sets: [{ id: 'set-1', position: 0, weightKg: 80, reps: 8, rpe: 8, done: true, warmup: false }]
      }]
    } as Session,
    activeIndex: 0,
    online: overrides.online ?? false,
    queue: { whenIdle: overrides.whenIdle ?? (async () => undefined), push: calls.queuePush } as never,
    recovery: overrides.recovery === undefined ? ({ operations: [] } as unknown as WorkoutRecoveryRecord) : overrides.recovery,
    recoveryConflict: overrides.recoveryConflict ?? false,
    planUpdate: { apply: async () => true, input: undefined } as unknown as FinishPlanUpdate,
    onlineFallback: { finish: overrides.onlineFallbackFinish ?? (async () => ({ id: 'session-1', active: false } as Session)) } as never,
    drain: calls.drain,
    cancelPendingDrain: calls.cancelPendingDrain,
    onFinish: calls.onFinish,
    onRecoveryChange: vi.fn(),
    setBusy: calls.setBusy,
    setConfirm: calls.setConfirm,
    setError: calls.setError,
    setFinishIntentAt: calls.setFinishIntentAt,
    setLocalStatus: vi.fn()
  });
  return { ...finishing, calls };
}

describe('useWorkoutFinish', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.finishBlocker.mockReturnValue(null);
    mocks.validateSessionDraft.mockReturnValue(null);
  });

  it('opens the confirmation and warms the completion modal views when nothing blocks the finish', () => {
    const { requestFinish, calls } = setup();
    requestFinish();
    expect(calls.setConfirm).toHaveBeenCalledWith('finish');
    expect(mocks.prefetchView).toHaveBeenCalledWith('sessionDetail');
    expect(mocks.prefetchView).toHaveBeenCalledWith('backgroundWorkoutSync');
    expect(mocks.haptic).not.toHaveBeenCalled();
  });

  it('buzzes a warning with the message when the finish is refused', () => {
    mocks.finishBlocker.mockReturnValue('Log or remove set 2 first.');
    const { requestFinish, calls } = setup();
    requestFinish();
    expect(calls.setError).toHaveBeenCalledWith('Log or remove set 2 first.');
    expect(calls.setConfirm).not.toHaveBeenCalled();
    expect(mocks.haptic).toHaveBeenCalledWith('warning');
  });

  it('refuses a finish during a version conflict without saving anything', async () => {
    const { finish, calls } = setup({ recoveryConflict: true });
    await finish();
    expect(calls.setError).toHaveBeenCalledWith('Resolve the workout version conflict before finishing.');
    expect(mocks.enqueueFinish).not.toHaveBeenCalled();
    expect(mocks.haptic).toHaveBeenCalledWith('warning');
  });

  it('confirms success and opens the completion modal immediately once recorded on the device offline', async () => {
    const { finish, calls } = setup({ online: false });
    await finish();
    expect(mocks.enqueueSave).toHaveBeenCalledBefore(mocks.enqueueFinish);
    expect(calls.cancelPendingDrain).toHaveBeenCalledTimes(1);
    expect(calls.setFinishIntentAt).toHaveBeenCalledTimes(1);
    expect(mocks.haptic).toHaveBeenCalledExactlyOnceWith('success');
    expect(calls.setConfirm).toHaveBeenCalledWith(null);
    expect(calls.onFinish).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'session-1', active: false, completedSets: 1, volumeKg: 640 }),
      { optimistic: true }
    );
  });

  it('opens the completion modal immediately online without waiting on a slow queue or server drain', async () => {
    const neverSettles = () => new Promise<void>(() => undefined);
    const { finish, calls } = setup({ online: true, whenIdle: neverSettles });

    await finish();

    expect(mocks.enqueueSave).toHaveBeenCalledBefore(mocks.enqueueFinish);
    expect(calls.cancelPendingDrain).toHaveBeenCalledTimes(1);
    expect(calls.drain).not.toHaveBeenCalled();
    expect(calls.onFinish).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'session-1', active: false, completedSets: 1, volumeKg: 640 }),
      { optimistic: true }
    );
  });

  it('waits on the server direct finish when local recovery is unavailable', async () => {
    const saved = { id: 'session-1', active: false, completedSets: 1 } as Session;
    const { finish, calls } = setup({ online: true, recovery: null, onlineFallbackFinish: async () => saved });

    await finish();

    expect(calls.onFinish).toHaveBeenCalledWith(saved);
  });

  it('gives no success when recording the finish fails', async () => {
    mocks.enqueueFinish.mockRejectedValueOnce(new Error('Device storage is full.'));
    const { finish, calls } = setup({ online: false });
    await finish();
    expect(calls.setFinishIntentAt).not.toHaveBeenCalled();
    expect(calls.onFinish).not.toHaveBeenCalled();
    expect(calls.setError).toHaveBeenCalledWith('Device storage is full.');
    expect(mocks.haptic).toHaveBeenCalledExactlyOnceWith('warning');
  });
});
