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
const server = vi.hoisted(() => ({ patchWorkoutSet: vi.fn(), getWorkout: vi.fn() }));
vi.mock('./api', () => ({
  api: server,
  ApiError: class ApiError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
    get conflict() { return this.status === 409; }
  }
}));

const { ApiError } = await import('./api');
const { enqueueSetEdits, getRecovery, startRecovery } = await import('./workoutRecovery');
const { drainWorkoutOutbox } = await import('./workoutOutbox');

const session = (revision: number, done: [boolean, boolean], secondReps = 8): Session => ({
  id: 'workout-1', templateId: 'day-1', programId: null, name: 'Push', note: '', active: true,
  startedAt: '2026-12-04T08:00:00.000Z', finishedAt: null, pausedAt: null, pausedSeconds: 0, revision,
  exercises: [{
    id: 'bench', exerciseId: 'bench-id', name: 'Bench Press', position: 0, note: '', prescription: [], sequenceGroup: '',
    substitutions: [], progression: null,
    sets: [
      { id: 'set-1', position: 0, weightKg: 60, reps: 8, rpe: null, done: done[0], warmup: false },
      { id: 'set-2', position: 1, weightKg: 60, reps: secondReps, rpe: null, done: done[1], warmup: false }
    ]
  }],
  volumeKg: null, completedSets: 0, warmupSets: 0
});

const doneSets = (value: Session) => value.exercises[0].sets.map(set => set.done);
const handlers = () => ({
  onSaved: vi.fn(), onFollowed: vi.fn(), onFinished: vi.fn(), onFinishReview: vi.fn(), onConflict: vi.fn()
});

/// This phone logged the second set; the request reaches a server the watch already moved on.
async function phoneLogsSecondSet() {
  await startRecovery({
    accountId: 'account', displayName: 'Lifter', sessionId: 'workout-1', draft: session(2, [false, false]),
    serverSession: session(2, [false, false]), preferences: { unit: 'kg', theme: 'dark', restAlerts: false }, activeIndex: 0
  });
  await enqueueSetEdits('account', session(2, [false, true]), { activeIndex: 0 });
}

beforeEach(() => { stored.clear(); vi.resetAllMocks(); });

describe('sending an edit after the watch changed the workout', () => {
  it('sends the phone set again on top of the watch set, without asking', async () => {
    await phoneLogsSecondSet();
    server.patchWorkoutSet
      .mockRejectedValueOnce(new ApiError('Changed elsewhere', 409))
      .mockResolvedValueOnce(session(4, [true, true]));
    server.getWorkout.mockResolvedValue(session(3, [true, false]));
    const calls = handlers();

    await drainWorkoutOutbox('account', 'workout-1', () => session(2, [false, false]), calls);

    expect(calls.onConflict).not.toHaveBeenCalled();
    expect(calls.onFollowed).toHaveBeenCalledOnce();
    expect(server.patchWorkoutSet).toHaveBeenCalledTimes(2);
    const held = (await getRecovery('account'))!;
    expect(held.operations).toEqual([]);
    expect(doneSets(held.draft)).toEqual([true, true]);
    expect(held.serverSession.revision).toBe(4);
  });

  it('logs a set whose suggested load the watch had re-aimed', async () => {
    await phoneLogsSecondSet();
    server.patchWorkoutSet
      .mockRejectedValueOnce(new ApiError('Changed elsewhere', 409))
      .mockResolvedValueOnce(session(4, [true, true]));
    server.getWorkout.mockResolvedValue(session(3, [true, false], 6));
    const calls = handlers();

    await drainWorkoutOutbox('account', 'workout-1', () => session(2, [false, false]), calls);

    expect(calls.onConflict).not.toHaveBeenCalled();
    expect((await getRecovery('account'))!.draft.exercises[0].sets[1].reps).toBe(8);
  });

  it('still asks when both logged the same set with different reps', async () => {
    await phoneLogsSecondSet();
    server.patchWorkoutSet.mockRejectedValue(new ApiError('Changed elsewhere', 409));
    server.getWorkout.mockResolvedValue(session(3, [false, true], 5));
    const calls = handlers();

    await expect(drainWorkoutOutbox('account', 'workout-1', () => session(2, [false, false]), calls)).rejects.toThrow('Changed elsewhere');

    expect(calls.onConflict).toHaveBeenCalledOnce();
    expect((await getRecovery('account'))!.draft.exercises[0].sets[1].reps).toBe(8);
  });
});
