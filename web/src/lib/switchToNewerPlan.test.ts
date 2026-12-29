import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';
import type { WorkoutRecoveryRecord } from './workoutRecovery';

const stored = new Map<string, WorkoutRecoveryRecord>();
vi.mock('./recoveryStorage', () => ({
  getRecoveryStorage: () => ({
    get: async (accountId: string) => structuredClone(stored.get(accountId) ?? null),
    put: async (record: WorkoutRecoveryRecord) => { stored.set(record.accountId, structuredClone(record)); },
    delete: async (accountId: string) => { stored.delete(accountId); },
    getLastAccountId: async () => null,
    setLastAccountId: async () => undefined
  })
}));
const startWorkout = vi.fn();
const saveWorkout = vi.fn();
vi.mock('./api', async () => ({ ...await vi.importActual<typeof import('./api')>('./api'), api: { startWorkout: (...input: unknown[]) => startWorkout(...input), saveWorkout } }));
vi.mock('./restTimer', () => ({ restTimer: { skip: () => undefined } }));

const { ApiError } = await import('./api');
const { switchToNewerPlan } = await import('./switchToNewerPlan');
const { drainWorkoutOutbox } = await import('./workoutOutbox');
const { enqueueSave, getRecovery, startRecovery } = await import('./workoutRecovery');

const session = (id: string): Session => ({
  id, templateId: 'day', programId: 'program', name: 'Push', note: '', active: true,
  startedAt: '2026-12-29T08:00:00.000Z', finishedAt: null, pausedAt: null, pausedSeconds: 0, revision: 0,
  exercises: [], volumeKg: null, completedSets: 0, warmupSets: 0
});
const data = { account: { id: 'account', displayName: 'Lifter' }, preferences: { unit: 'kg', theme: 'dark', restAlerts: false } } as never;
const queue = { whenIdle: async () => undefined };

beforeEach(async () => {
  stored.clear();
  startWorkout.mockReset();
  saveWorkout.mockReset();
  await startRecovery({
    accountId: 'account', displayName: 'Lifter', sessionId: 'older', draft: session('older'), serverSession: session('older'),
    preferences: { unit: 'kg', theme: 'dark', restAlerts: false }, activeIndex: 0
  });
});

describe('switchToNewerPlan', () => {
  it('starts the plan in place of the older copy and keeps the new workout on this device', async () => {
    startWorkout.mockResolvedValue(session('newer'));

    const next = await switchToNewerPlan(data, session('older'), queue, 'mutation', ['set-1']);

    expect(startWorkout).toHaveBeenCalledWith('day', undefined, 'mutation', { replaces: 'older', removeLoggedSets: ['set-1'] });
    expect(next.session.id).toBe('newer');
    expect(next.recovery).toMatchObject({ sessionId: 'newer', operations: [] });
    expect(next.recovery?.pendingStart).toBeUndefined();
    expect((await getRecovery('account'))?.sessionId).toBe('newer');
  });

  it('keeps the older workout here when the server refuses or does not answer', async () => {
    startWorkout.mockRejectedValue(new ApiError('Another set was logged, so this workout was kept. Check it before switching.', 409));
    await expect(switchToNewerPlan(data, session('older'), queue, 'mutation', ['set-1'])).rejects.toThrow('Another set was logged');
    expect((await getRecovery('account'))?.sessionId).toBe('older');
  });

  it('never lets a waiting edit of the older workout go out after the switch', async () => {
    await enqueueSave('account', { ...session('older'), note: 'typed before the question' }, { activeIndex: 0 });
    let drain = Promise.resolve();
    startWorkout.mockImplementation(async () => {
      drain = drainWorkoutOutbox('account', 'older', () => session('older'), {
        onSaved: () => undefined, onFinished: () => undefined, onConflict: () => undefined
      });
      return session('newer');
    });

    await switchToNewerPlan(data, session('older'), queue, 'mutation', ['set-1']);
    await drain;

    expect(saveWorkout).not.toHaveBeenCalled();
    expect((await getRecovery('account'))?.sessionId).toBe('newer');
  });
});
