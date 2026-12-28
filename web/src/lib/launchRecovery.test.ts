import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';
import type { WorkoutRecoveryRecord } from './workoutRecovery';

// The device copy as a plain map: a reopened app reads exactly what was last written.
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

const { enqueueFinish, enqueueRest, enqueueSetEdits, getRecovery, persistDraftOnly, startRecovery } = await import('./workoutRecovery');
const { reconcileEndedWorkout, reconcileReopenedWorkout } = await import('./launchRecovery');
const { ApiError, api } = await import('./api');

const account = { id: 'account', displayName: 'Lifter' };
const preferences = { unit: 'kg' as const, theme: 'dark' as const, restAlerts: false };

const session = (revision: number, done: [boolean, boolean]): Session => ({
  id: 'workout-1', templateId: 'day-1', programId: null, name: 'Push', note: '', active: true,
  startedAt: '2026-10-04T08:00:00.000Z', finishedAt: null, pausedAt: null, pausedSeconds: 0, revision,
  exercises: [{
    id: 'bench', exerciseId: 'bench-id', name: 'Bench Press', position: 0, note: '', prescription: [], sequenceGroup: '',
    substitutions: [], progression: null,
    sets: [
      { id: 'set-1', position: 0, weightKg: 60, reps: 8, rpe: null, done: done[0], warmup: false },
      { id: 'set-2', position: 1, weightKg: 60, reps: 8, rpe: null, done: done[1], warmup: false }
    ]
  }],
  volumeKg: null, completedSets: 0, warmupSets: 0
});

const doneSets = (record: WorkoutRecoveryRecord | null) => record?.draft.exercises[0].sets.map(set => set.done);

async function reopen(server: Session) {
  const local = (await getRecovery(account.id))!;
  return reconcileReopenedWorkout(local, server, account, preferences);
}

beforeEach(async () => {
  stored.clear();
  vi.restoreAllMocks();
  await startRecovery({
    accountId: account.id, displayName: account.displayName, sessionId: 'workout-1',
    draft: session(2, [false, false]), serverSession: session(2, [false, false]), preferences, activeIndex: 0
  });
});

describe('reopening the workout this device holds', () => {
  // A set logged on the watch or another device while this one was closed once came back
  // unlogged here: the newer server copy was recorded but the old draft was kept.
  it('shows sets another device logged while this one had nothing waiting to send', async () => {
    const reopened = await reopen(session(3, [true, false]));

    expect(doneSets(reopened)).toEqual([true, false]);
    expect(reopened.conflict).toBe(false);
    expect(doneSets(await getRecovery(account.id))).toEqual([true, false]);
  });

  it('takes the loads of a gym changed elsewhere though the workout itself did not move', async () => {
    const server = session(2, [false, false]);
    server.exercises[0] = { ...server.exercises[0], availableLoadsKg: [20, 30] };

    await reopen(server);

    expect((await getRecovery(account.id))?.serverSession.exercises[0].availableLoadsKg).toEqual([20, 30]);
  });

  it('writes nothing when the server has exactly what this device holds', async () => {
    const before = (await getRecovery(account.id))!.updatedAt;
    await new Promise(resolve => setTimeout(resolve, 5));

    await reopen(session(2, [false, false]));

    expect((await getRecovery(account.id))?.updatedAt).toBe(before);
  });

  it('repairs a device copy an earlier reopen left behind the server', async () => {
    const stale = (await getRecovery(account.id))!;
    stored.set(account.id, { ...stale, serverSession: session(3, [true, false]) });

    const reopened = await reopen(session(3, [true, false]));

    expect(doneSets(reopened)).toEqual([true, false]);
    expect(reopened.conflict).toBe(false);
  });

  it('keeps an edit still waiting to be sent when the server has not moved', async () => {
    await enqueueSetEdits(account.id, session(2, [false, true]), { activeIndex: 0 });

    const reopened = await reopen(session(2, [false, false]));

    expect(doneSets(reopened)).toEqual([false, true]);
    expect(reopened.conflict).toBe(false);
    expect(reopened.operations.length).toBeGreaterThan(0);
  });

  it('keeps both sets when this device and another each logged a different one', async () => {
    await enqueueSetEdits(account.id, session(2, [false, true]), { activeIndex: 0 });

    const reopened = await reopen(session(3, [true, false]));

    expect(doneSets(reopened)).toEqual([true, true]);
    expect(reopened.conflict).toBe(false);
    expect(reopened.operations.length).toBeGreaterThan(0);
  });

  it('asks for a review when both devices logged the same set differently', async () => {
    await enqueueSetEdits(account.id, session(2, [false, true]), { activeIndex: 0 });
    const other = session(3, [false, true]);
    other.exercises[0].sets[1].reps = 5;

    const reopened = await reopen(other);

    expect(reopened.draft.exercises[0].sets[1].reps).toBe(8);
    expect(reopened.conflict).toBe(true);
  });
});

describe('opening the app on a workout that ended on another device', () => {
  const rest = { revision: 2, action: 'start' as const, seconds: 90, generation: 'rest-1', occurredAt: '2026-10-04T08:10:00.000Z' };
  const finished = (done: [boolean, boolean]): Session => ({ ...session(4, done), active: false, finishedAt: '2026-10-04T09:00:00.000Z' });
  const answers = (answer: Session | InstanceType<typeof ApiError>) => {
    const read = vi.spyOn(api, 'getWorkout');
    return answer instanceof ApiError ? read.mockRejectedValue(answer) : read.mockResolvedValue(answer);
  };
  const reconcile = async () => reconcileEndedWorkout((await getRecovery(account.id))!);
  const typeHalfASet = async () => {
    const typed = session(2, [false, false]);
    typed.exercises[0].sets[0].reps = 3;
    await persistDraftOnly(account.id, typed, { activeIndex: 0 });
  };

  it('lets go of a half-typed number and a rest once the watch finished the workout', async () => {
    await typeHalfASet();
    await enqueueRest(account.id, 'workout-1', rest);
    answers(finished([true, true]));

    expect(await reconcile()).toBeNull();
    expect(await getRecovery(account.id)).toBeNull();
  });

  it('asks nothing of the server when nothing was waiting here', async () => {
    const read = answers(finished([true, true]));
    expect(await reconcile()).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps a set logged only here for the lifter to decide about', async () => {
    await enqueueSetEdits(account.id, session(2, [true, false]), { activeIndex: 0 });
    answers(finished([false, false]));

    expect(await reconcile()).toMatchObject({ conflict: true, serverSession: { active: false, finishedAt: '2026-10-04T09:00:00.000Z' } });
  });

  it('lets a discarded workout go, and never calls it open again when a set here would be lost', async () => {
    await typeHalfASet();
    answers(new ApiError('That workout no longer exists.', 404));
    expect(await reconcile()).toBeNull();

    await startRecovery({
      accountId: account.id, displayName: account.displayName, sessionId: 'workout-1',
      draft: session(2, [false, false]), serverSession: session(2, [false, false]), preferences, activeIndex: 0
    });
    await enqueueSetEdits(account.id, session(2, [true, false]), { activeIndex: 0 });
    expect(await reconcile()).toMatchObject({ conflict: true, serverSession: { active: false, finishedAt: null } });
  });

  it('keeps a workout finished here though it was discarded elsewhere', async () => {
    await enqueueFinish(account.id, '2026-10-04T09:00:00.000Z', session(2, [false, false]));
    answers(new ApiError('That workout no longer exists.', 404));
    expect(await reconcile()).toMatchObject({ conflict: true });
  });

  it('changes nothing while the server cannot say how it ended, or when it is open after all', async () => {
    await enqueueRest(account.id, 'workout-1', rest);
    for (const answer of [new ApiError('offline', 0), new ApiError('busy', 503), session(3, [true, false])]) {
      answers(answer);
      expect(await reconcile()).toMatchObject({ conflict: false, operations: [{ type: 'rest' }] });
    }
  });
});
