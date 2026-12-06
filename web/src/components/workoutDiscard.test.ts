import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';

const stored = new Map<string, WorkoutRecoveryRecord>();
vi.mock('../lib/recoveryStorage', () => ({
  getRecoveryStorage: () => ({
    get: async (accountId: string) => structuredClone(stored.get(accountId) ?? null),
    put: async (record: WorkoutRecoveryRecord) => { stored.set(record.accountId, structuredClone(record)); },
    delete: async (accountId: string) => { stored.delete(accountId); },
    getLastAccountId: async () => null,
    setLastAccountId: async () => undefined
  })
}));
const discarded: string[] = [];
const startedPrepared: string[] = [];
let discardInFlight: (() => void) | null = null;
let finishServerDiscard: (() => void) | null = null;
vi.mock('../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../lib/api')>('../lib/api');
  return {
    ...actual,
    api: {
      discardWorkout: async (id: string) => {
        discarded.push(id);
        if (discardInFlight) {
          const notify = discardInFlight;
          discardInFlight = null;
          notify();
          await new Promise<void>(resolve => { finishServerDiscard = resolve; });
        }
      },
      startPreparedWorkout: async (id: string) => {
        startedPrepared.push(id);
        return session(id);
      }
    }
  };
});
vi.mock('../lib/restTimer', () => ({ restTimer: { skip: () => undefined } }));

const { discardWorkout } = await import('./workoutDiscard');
const { drainWorkoutOutbox } = await import('../lib/workoutOutbox');
const { getRecovery, startRecovery } = await import('../lib/workoutRecovery');

const session = (id: string): Session => ({
  id, templateId: null, programId: null, name: 'Push', note: '', active: true,
  startedAt: '2026-12-06T08:00:00.000Z', finishedAt: null, pausedAt: null, pausedSeconds: 0, revision: 1,
  exercises: [], volumeKg: null, completedSets: 0, warmupSets: 0
});
const queue = { whenIdle: async () => undefined, dismissFailure: () => undefined } as never;

function options(sessionId: string, recovery: WorkoutRecoveryRecord | null) {
  const changes: (WorkoutRecoveryRecord | null)[] = [];
  const onDiscard = vi.fn();
  return {
    changes, onDiscard,
    run: () => discardWorkout({
      accountId: 'account', sessionId, connected: true, recovery, queue,
      onRecoveryChange: record => changes.push(record), onDiscard,
      setBusy: () => undefined, setConfirm: () => undefined, setError: () => undefined
    })
  };
}

beforeEach(async () => {
  stored.clear();
  discarded.length = 0;
  startedPrepared.length = 0;
  discardInFlight = null;
  finishServerDiscard = null;
  await startRecovery({
    accountId: 'account', displayName: 'Lifter', sessionId: 'phone-offline', draft: session('phone-offline'),
    serverSession: session('phone-offline'), preferences: { unit: 'kg', theme: 'dark', restAlerts: false }, activeIndex: 0,
    pendingStart: true
  });
});

describe('discarding a workout', () => {
  it('keeps this device\'s offline log when another workout is discarded', async () => {
    const recovery = await getRecovery('account');
    const discard = options('other-device', recovery);
    await discard.run();

    expect(discarded).toEqual(['other-device']);
    expect((await getRecovery('account'))?.sessionId).toBe('phone-offline');
    expect(discard.changes).toEqual([]);
    expect(discard.onDiscard).toHaveBeenCalled();
  });

  it('clears the device copy of the workout it discards', async () => {
    const recovery = await getRecovery('account');
    const discard = options('phone-offline', recovery);
    await discard.run();

    expect(discarded).toEqual(['phone-offline']);
    expect(await getRecovery('account')).toBeNull();
    expect(discard.changes).toEqual([null]);
  });

  it('cancels a pending drain and serializes with a delayed sync so discard never leaves a workout open', async () => {
    const recovery = await getRecovery('account');
    const cancelPendingDrain = vi.fn();
    const serverDiscardStarted = new Promise<void>(resolve => { discardInFlight = resolve; });
    const discardPromise = discardWorkout({
      accountId: 'account', sessionId: 'phone-offline', connected: true, recovery, queue, cancelPendingDrain,
      onRecoveryChange: () => undefined, onDiscard: () => undefined,
      setBusy: () => undefined, setConfirm: () => undefined, setError: () => undefined
    });
    await serverDiscardStarted;
    // A delayed sync trying to start the prepared workout while discard owns the recovery lock
    // waits until discard clears recovery and then sees nothing to send.
    const lateDrain = drainWorkoutOutbox('account', 'phone-offline', () => session('phone-offline'), {
      onSaved: () => undefined, onFinished: () => undefined, onConflict: () => undefined
    });
    finishServerDiscard?.();
    await Promise.all([discardPromise, lateDrain]);

    expect(cancelPendingDrain).toHaveBeenCalled();
    expect(discarded).toEqual(['phone-offline']);
    expect(startedPrepared).toEqual([]);
    expect(await getRecovery('account')).toBeNull();
  });
});
