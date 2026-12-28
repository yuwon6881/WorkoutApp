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
const server = vi.hoisted(() => ({ patchWorkoutSet: vi.fn(), getWorkout: vi.fn(), saveWorkout: vi.fn(), mutateWorkoutRest: vi.fn() }));
vi.mock('./api', () => ({
  api: server,
  ApiError: class ApiError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
    get conflict() { return this.status === 409; }
  }
}));

const { ApiError } = await import('./api');
const { enqueueRest, enqueueSave, enqueueSetEdits, getRecovery, startRecovery } = await import('./workoutRecovery');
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

/// This phone changed the workout's shape, which goes up as one full save of everything.
async function phoneSaves(change: (draft: Session) => void) {
  const draft = session(2, [false, false]);
  change(draft);
  await startRecovery({
    accountId: 'account', displayName: 'Lifter', sessionId: 'workout-1', draft: session(2, [false, false]),
    serverSession: session(2, [false, false]), preferences: { unit: 'kg', theme: 'dark', restAlerts: false }, activeIndex: 0
  });
  await enqueueSave('account', draft, { activeIndex: 0 });
  // The server keeps whatever it is sent, as the API does.
  server.saveWorkout
    .mockRejectedValueOnce(new ApiError('Changed elsewhere', 409))
    .mockImplementationOnce(async (_id: string, payload: { exercises: { sets: object[] }[] }) => {
      const saved = session(4, [false, false]);
      saved.note = (payload as unknown as Session).note;
      saved.exercises[0].sets = payload.exercises[0].sets.map((set, position) => ({ ...set, position })) as Session['exercises'][0]['sets'];
      return saved;
    });
}
const addSet = (draft: Session) => draft.exercises[0].sets.push({ id: 'set-3', position: 2, weightKg: 60, reps: 8, rpe: null, done: false, warmup: false });

describe('sending a full save after the watch logged a set', () => {
  it('keeps the added set and note, and the watch set, without asking', async () => {
    await phoneSaves(draft => { addSet(draft); draft.note = 'Felt strong'; });
    server.getWorkout.mockResolvedValue(session(3, [true, false]));
    const calls = handlers();

    await drainWorkoutOutbox('account', 'workout-1', () => session(2, [false, false]), calls);

    expect(calls.onConflict).not.toHaveBeenCalled();
    const sent = server.saveWorkout.mock.calls[1][1];
    expect(sent).toMatchObject({ revision: 3, note: 'Felt strong' });
    expect(sent.exercises[0].sets.map((set: { done: boolean }) => set.done)).toEqual([true, false, false]);
    const held = (await getRecovery('account'))!;
    expect(held.operations).toEqual([]);
    expect(doneSets(held.draft)).toEqual([true, false, false]);
  });

  it.each([
    ['the phone removed the set the watch logged', (draft: Session) => { draft.exercises[0].sets.shift(); }],
    ['both logged the same set with different reps', (draft: Session) => { addSet(draft); Object.assign(draft.exercises[0].sets[0], { done: true, reps: 5 }); }],
    ['an added warm-up would leave the watch set behind an open one', (draft: Session) => {
      draft.exercises[0].sets.unshift({ id: 'warm-up', position: 0, weightKg: 20, reps: 10, rpe: null, done: false, warmup: true });
    }]
  ])('still asks when %s', async (_name, change) => {
    await phoneSaves(change);
    server.getWorkout.mockResolvedValue(session(3, [true, false]));
    const calls = handlers();

    await expect(drainWorkoutOutbox('account', 'workout-1', () => session(2, [false, false]), calls)).rejects.toThrow('Changed elsewhere');

    expect(calls.onConflict).toHaveBeenCalledOnce();
    expect(server.saveWorkout).toHaveBeenCalledOnce();
  });
});

describe('a rest change the server had nothing to do for', () => {
  it('still takes in the set the watch logged meanwhile', async () => {
    const base = session(2, [false, false]);
    const ended = { generation: null, status: 'idle', deadlineUtc: null, pausedRemainingMs: 0 } as unknown as Session['rest'];
    await startRecovery({
      accountId: 'account', displayName: 'Lifter', sessionId: 'workout-1', draft: base, serverSession: base,
      preferences: { unit: 'kg', theme: 'dark', restAlerts: false }, activeIndex: 0
    });
    await enqueueRest('account', 'workout-1', { revision: 2, action: 'extend', seconds: 30, generation: 'phone' });
    // The watch's set made revision 3; an extension of a rest already over adds none of its own.
    server.mutateWorkoutRest.mockResolvedValueOnce({ ...session(3, [true, false]), rest: ended });

    await drainWorkoutOutbox('account', 'workout-1', () => base, handlers());

    const held = await getRecovery('account');
    expect(doneSets(held!.draft)).toEqual([true, false]);
    expect(held!.rest).toMatchObject({ generation: null, status: 'idle' });
  });
});

describe('a rest changed right after logging its set', () => {
  it('is kept when the watch had started a different rest meanwhile', async () => {
    const restOf = (generation: string) => ({ status: 'running', generation, deadlineUtc: '2026-12-04T08:10:00.000Z', pausedRemainingMs: null }) as unknown as Session['rest'];
    const start = { revision: 2, action: 'start' as const, seconds: 90, generation: 'phone-rest' };
    const base = session(2, [false, false]);
    await startRecovery({
      accountId: 'account', displayName: 'Lifter', sessionId: 'workout-1', draft: base, serverSession: base,
      preferences: { unit: 'kg', theme: 'dark', restAlerts: false }, activeIndex: 0
    });
    await enqueueSetEdits('account', session(2, [false, true]), { activeIndex: 0 }, start, undefined, 'set-2');
    await enqueueRest('account', 'workout-1', { revision: 2, action: 'extend', seconds: 30, generation: 'phone-extended' });
    server.patchWorkoutSet
      .mockRejectedValueOnce(new ApiError('Changed elsewhere', 409))
      .mockResolvedValueOnce({ ...session(4, [true, true]), rest: restOf('phone-rest') });
    server.mutateWorkoutRest.mockResolvedValueOnce({ ...session(5, [true, true]), rest: restOf('phone-extended') });
    server.getWorkout.mockResolvedValue({ ...session(3, [true, false]), rest: restOf('watch-rest') });
    const calls = handlers();
    let held = base;
    calls.onSaved.mockImplementation((saved: Session) => { held = saved; });

    await drainWorkoutOutbox('account', 'workout-1', () => held, calls);

    expect(calls.onConflict).not.toHaveBeenCalled();
    expect(server.mutateWorkoutRest).toHaveBeenCalledOnce();
    expect(server.mutateWorkoutRest.mock.calls[0][1]).toMatchObject({ action: 'extend', expectedGeneration: 'phone-rest' });
  });
});
