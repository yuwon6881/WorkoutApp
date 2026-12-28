import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';
import type { WorkoutRecoveryRecord } from './workoutRecovery';
import { unplannedPrescription } from './workoutDraft';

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
const server = vi.hoisted(() => ({ activeWorkoutVersion: vi.fn(), getWorkout: vi.fn(), setWorkoutFocus: vi.fn() }));
vi.mock('./api', () => ({ api: server, ApiError: class ApiError extends Error {} }));

const { clearSettledRecovery, enqueueSetEdits, getRecovery, persistDraftOnly, saveNavigation, startRecovery } = await import('./workoutRecovery');
const { checkLiveWorkout } = await import('./liveWorkoutSync');
const { draftWithStoredChanges, withAdoptedChanges } = await import('./workoutLiveMerge');
const { whileSaving } = await import('./savingDraft');
const { FOCUS_EPOCH } = await import('./workoutFocus');

const preferences = { unit: 'kg' as const, theme: 'dark' as const, restAlerts: false };
const session = (revision: number, done: [boolean, boolean]): Session => ({
  id: 'workout-1', templateId: 'day-1', programId: null, name: 'Push', note: '', active: true,
  startedAt: '2026-12-04T08:00:00.000Z', finishedAt: null, pausedAt: null, pausedSeconds: 0, revision,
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
const twoExerciseSession = (revision: number, done: [boolean, boolean]): Session => ({
  ...session(revision, done),
  exercises: [
    session(revision, done).exercises[0],
    {
      id: 'row', exerciseId: 'row-id', name: 'Barbell Row', position: 1, note: '', prescription: [], sequenceGroup: '',
      substitutions: [], progression: null,
      sets: [{ id: 'set-3', position: 0, weightKg: 50, reps: 10, rpe: null, done: false, warmup: false }]
    }
  ]
});
const live = { accountId: 'account', sessionId: 'workout-1', revision: 2 };
const sets = (value: Session) => value.exercises[0].sets;

function serverHolds(value: Session) {
  server.activeWorkoutVersion.mockResolvedValue(value.active ? { id: value.id, revision: value.revision } : { id: null, revision: null });
  server.getWorkout.mockResolvedValue(value);
}

beforeEach(async () => {
  stored.clear();
  vi.resetAllMocks();
  server.setWorkoutFocus.mockResolvedValue({ activeExerciseId: null, activeExerciseUpdatedAt: null });
  await startRecovery({
    accountId: 'account', displayName: 'Lifter', sessionId: 'workout-1',
    draft: session(2, [false, false]), serverSession: session(2, [false, false]), preferences, activeIndex: 0
  });
});

describe('following an open workout on another device', () => {
  it('reads only the version while nothing changed', async () => {
    serverHolds(session(2, [false, false]));

    expect(await checkLiveWorkout(live)).toEqual({ kind: 'none' });
    expect(server.getWorkout).not.toHaveBeenCalled();
  });

  it('tells the server what it has when it wants the answer held', async () => {
    serverHolds(session(2, [false, false]));
    await checkLiveWorkout(live, undefined, true);
    expect(server.activeWorkoutVersion).toHaveBeenCalledWith(undefined, { sessionId: 'workout-1', sinceRevision: 2, sinceFocusAt: FOCUS_EPOCH, hold: true });
  });

  it('does not read back its own edit, saved while the answer was held', async () => {
    serverHolds(session(3, [true, false]));
    await checkLiveWorkout(live);
    server.getWorkout.mockClear();

    expect(await checkLiveWorkout(live, undefined, true)).toEqual({ kind: 'none' });
    expect(server.getWorkout).not.toHaveBeenCalled();
  });

  it('shows a set and rest the watch logged', async () => {
    const rest = { status: 'running', generation: 'watch-1' } as unknown as Session['rest'];
    serverHolds({ ...session(3, [true, false]), rest });

    const change = await checkLiveWorkout(live);

    expect(change.kind).toBe('changed');
    const held = (await getRecovery('account'))!;
    expect(sets(held.draft).map(set => set.done)).toEqual([true, false]);
    expect(held.rest).toEqual(rest);
    expect(held.serverSession.revision).toBe(3);
  });

  it('adopts a remote set after a blank workout save normalizes missing source fields to null', async () => {
    const draft = { ...session(2, [true, false]), templateId: null };
    const exercise = draft.exercises[0];
    exercise.prescription = exercise.sets.map(() => unplannedPrescription('external'));
    const saved = structuredClone(draft);
    Object.assign(saved.exercises[0], { sourceTemplateExerciseId: null, sourceSlotKey: null, sourcePhaseId: null, sourcePage: null });
    saved.exercises[0].prescription.forEach(set => { set.sourcePage = null; });
    await startRecovery({ accountId: 'account', displayName: 'Lifter', sessionId: draft.id, draft, serverSession: saved, preferences, activeIndex: 0 });
    const remote = { ...structuredClone(saved), revision: 3 };
    sets(remote)[1].done = true;
    serverHolds(remote);

    expect((await checkLiveWorkout(live)).kind).toBe('changed');
    expect(sets((await getRecovery('account'))!.draft).map(set => set.done)).toEqual([true, true]);
  });

  it('does not silently drop a remote exercise restSeconds-only change', async () => {
    const base = session(2, [false, false]);
    base.exercises[0].restSeconds = 90;
    await startRecovery({ accountId: 'account', displayName: 'Lifter', sessionId: base.id, draft: base, serverSession: base, preferences, activeIndex: 0 });
    const remote = structuredClone(base);
    remote.revision = 3;
    remote.exercises[0].restSeconds = 120;
    serverHolds(remote);

    const change = await checkLiveWorkout(live);
    expect(change.kind).toBe('reload');
  });

  it('stops offering Restore once the server does, when the watch logs a set of a swapped exercise', async () => {
    const swapped = (revision: number, done: boolean, canRestore: boolean) => {
      const value = session(revision, [done, false]);
      return { ...value, exercises: value.exercises.map(exercise => ({ ...exercise, canRestore })) };
    };
    await startRecovery({ accountId: 'account', displayName: 'Lifter', sessionId: 'workout-1', draft: swapped(2, false, true),
      serverSession: swapped(2, false, true), preferences, activeIndex: 0 });
    server.activeWorkoutVersion.mockResolvedValue({ id: 'workout-1', revision: 3 });
    server.getWorkout.mockResolvedValue(swapped(3, true, false));
    const change = await checkLiveWorkout(live);
    expect(change).toMatchObject({ kind: 'changed', recovery: { draft: { exercises: [{ canRestore: false }] } } });
  });

  it('keeps the next set\'s half-typed entry while taking in the watch\'s set', async () => {
    const typing = session(2, [false, false]);
    typing.exercises[0].sets[1].reps = 5;
    await persistDraftOnly('account', typing, { activeIndex: 0 });
    serverHolds(session(3, [true, false]));

    const change = await checkLiveWorkout(live);

    expect(change.kind).toBe('changed');
    const held = (await getRecovery('account'))!;
    expect(sets(held.draft)[0].done).toBe(true);
    expect(sets(held.draft)[1].reps).toBe(5);
    expect(held.conflict).toBe(false);
  });

  it('keeps a logged set half corrected here while the watch logs another', async () => {
    serverHolds(session(3, [true, false]));
    await checkLiveWorkout(live);
    const correcting = session(3, [true, false]);
    correcting.exercises[0].sets[0].reps = null;
    await persistDraftOnly('account', correcting, { activeIndex: 0 });
    serverHolds(session(4, [true, true]));

    const change = await checkLiveWorkout({ ...live, revision: 3 });

    expect(change.kind).toBe('changed');
    const held = (await getRecovery('account'))!;
    expect(sets(held.draft)[0].reps).toBeNull();
    expect(sets(held.draft)[1].done).toBe(true);
  });

  it('keeps a set just added on the page, which the stored copy has not seen, when the watch logs another', async () => {
    const page = session(2, [false, false]);
    page.exercises[0].sets.push({ id: 'added', position: 2, weightKg: 60, reps: 8, rpe: null, done: false, warmup: false });
    serverHolds(session(3, [true, false]));
    const change = await checkLiveWorkout(live);
    if (change.kind !== 'changed') throw new Error(change.kind);

    const shown = draftWithStoredChanges(page, session(2, [false, false]), change.recovery);

    expect(sets(shown).map(set => [set.id, set.done])).toEqual([['set-1', true], ['set-2', false], ['added', false]]);
    // With nothing new from another device (a review just settled), the stored copy is the answer.
    expect(draftWithStoredChanges(shown, change.session, change.recovery)).toBe(change.recovery.draft);
  });

  it('keeps a weight still being saved when a refresh brings the copy from before it', async () => {
    const page = session(2, [false, false]);
    page.exercises[0].sets[0].weightKg = 55;
    const stored = { ...(await getRecovery('account'))!, operations: [] };
    let land!: () => void;
    const saving = whileSaving(page, () => new Promise<void>(resolve => { land = resolve; }));

    expect(sets(draftWithStoredChanges(page, session(2, [false, false]), stored))[0].weightKg).toBe(55);

    land();
    await saving;
    expect(draftWithStoredChanges(page, session(2, [false, false]), stored)).toBe(stored.draft);
  });

  it('never un-logs the watch\'s set with an edit built before it was shown', async () => {
    serverHolds(session(3, [true, false]));
    await checkLiveWorkout(live);

    const stale = session(2, [false, true]);
    const record = await enqueueSetEdits('account', stale, { activeIndex: 0 });

    expect(sets(withAdoptedChanges(stale)).map(set => set.done)).toEqual([true, true]);
    const patched = record!.operations.flatMap(operation => operation.type === 'setPatch' ? [operation.setId] : []);
    expect(patched).toEqual(['set-2']);
  });

  it('leaves an edit waiting here to be sent first', async () => {
    await enqueueSetEdits('account', session(2, [false, true]), { activeIndex: 0 });
    serverHolds(session(3, [true, false]));

    expect(await checkLiveWorkout(live)).toEqual({ kind: 'none' });
  });

  it('reports a workout finished on the watch and lets go of the device copy', async () => {
    serverHolds({ ...session(4, [true, true]), active: false, finishedAt: '2026-12-04T09:00:00.000Z' });

    expect((await checkLiveWorkout(live)).kind).toBe('finished');
    expect(await getRecovery('account')).toBeNull();
  });

  it('keeps a set logged here at the very moment the watch finishes', async () => {
    serverHolds({ ...session(4, [true, false]), active: false, finishedAt: '2026-12-04T09:00:00.000Z' });
    // Queued first, so it is written between the check's last read and its delete.
    const checking = checkLiveWorkout(live);
    const logging = enqueueSetEdits('account', session(2, [false, true]), { activeIndex: 0 });

    expect((await checking).kind).toBe('none');
    await logging;
    expect((await getRecovery('account'))?.operations).toHaveLength(1);
    expect(sets((await getRecovery('account'))!.draft)[1].done).toBe(true);
  });

  it('lets go of a settled copy only, checking in the same step as the delete', async () => {
    const logging = enqueueSetEdits('account', session(2, [false, true]), { activeIndex: 0 });
    const clearing = clearSettledRecovery('account', 'workout-1');
    await logging;
    expect(await clearing).toBe(false);
    expect((await getRecovery('account'))?.operations).toHaveLength(1);
  });

  it('asks for a full read when the exercise list changed or the workout is gone', async () => {
    const swapped = session(3, [false, false]);
    swapped.exercises[0].name = 'Incline Press';
    serverHolds(swapped);
    expect(await checkLiveWorkout(live)).toEqual({ kind: 'reload' });

    server.activeWorkoutVersion.mockResolvedValue({ id: null, revision: null });
    server.getWorkout.mockRejectedValue(Object.assign(new Error('gone'), { status: 404 }));
    expect(await checkLiveWorkout(live)).toEqual({ kind: 'reload' });
  });

  it('adopts a changed session returned inline by activeWorkoutVersion in one round trip', async () => {
    const updated = session(3, [true, false]);
    server.activeWorkoutVersion.mockResolvedValue({ id: updated.id, revision: updated.revision, session: updated });

    const change = await checkLiveWorkout(live);

    expect(change.kind).toBe('changed');
    expect(server.getWorkout).not.toHaveBeenCalled();
    expect(server.activeWorkoutVersion).toHaveBeenCalledWith(undefined, { sessionId: live.sessionId, sinceRevision: live.revision, sinceFocusAt: FOCUS_EPOCH });
  });

  it('adopts a newer watch focus without loading the full session', async () => {
    const multi = twoExerciseSession(2, [false, false]);
    await startRecovery({ accountId: 'account', displayName: 'Lifter', sessionId: multi.id, draft: multi, serverSession: multi, preferences, activeIndex: 0 });
    server.activeWorkoutVersion.mockResolvedValue({
      id: multi.id, revision: 2, activeExerciseId: 'row', activeExerciseUpdatedAt: '2026-12-04T08:05:00.000Z'
    });

    const change = await checkLiveWorkout(live);

    expect(change.kind).toBe('changed');
    if (change.kind !== 'changed') throw new Error(change.kind);
    expect(change.focusOnly).toBe(true);
    expect(change.recovery.activeIndex).toBe(1);
    expect(change.recovery.activeExerciseUpdatedAt).toBe('2026-12-04T08:05:00.000Z');
    expect(server.getWorkout).not.toHaveBeenCalled();
  });

  it('keeps a newer local focus made offline and pushes it back to the server on reconnect', async () => {
    const multi = twoExerciseSession(2, [false, false]);
    await startRecovery({ accountId: 'account', displayName: 'Lifter', sessionId: multi.id, draft: multi, serverSession: multi, preferences, activeIndex: 0 });
    await saveNavigation('account', multi.id, { activeIndex: 1, activeExerciseUpdatedAt: '2026-12-04T08:06:00.000Z' });
    server.activeWorkoutVersion.mockResolvedValue({
      id: multi.id, revision: 2, activeExerciseId: 'bench', activeExerciseUpdatedAt: '2026-12-04T08:05:00.000Z'
    });

    const change = await checkLiveWorkout({ ...live, focusUpdatedAt: '2026-12-04T08:06:00.000Z' });

    expect(change).toEqual({ kind: 'none' });
    expect((await getRecovery('account'))?.activeIndex).toBe(1);
    expect(server.setWorkoutFocus).toHaveBeenCalledWith('workout-1', {
      exerciseId: 'row', occurredAt: '2026-12-04T08:06:00.000Z'
    });
  });

  it('takes the clamped stamp the server answers for a focus it sent, so later checks do not send it again', async () => {
    const multi = twoExerciseSession(2, [false, false]);
    await startRecovery({ accountId: 'account', displayName: 'Lifter', sessionId: multi.id, draft: multi, serverSession: multi, preferences, activeIndex: 0 });
    await saveNavigation('account', multi.id, { activeIndex: 1, activeExerciseUpdatedAt: '2026-12-04T08:09:00.000Z' });
    server.activeWorkoutVersion.mockResolvedValue({
      id: multi.id, revision: 2, activeExerciseId: 'bench', activeExerciseUpdatedAt: '2026-12-04T08:05:00.000Z'
    });
    // The device clock ran ahead; the server keeps the focus at its own now.
    server.setWorkoutFocus.mockResolvedValue({ activeExerciseId: 'row', activeExerciseUpdatedAt: '2026-12-04T08:07:00.000Z' });

    // The page is told too, or it would go on holding the stamp from ahead of the server's clock.
    const change = await checkLiveWorkout(live);
    expect(change).toMatchObject({ kind: 'changed', focusOnly: true, recovery: { activeIndex: 1, activeExerciseUpdatedAt: '2026-12-04T08:07:00.000Z' } });
    const settled = await getRecovery('account');
    expect(settled?.activeIndex).toBe(1);
    expect(settled?.activeExerciseUpdatedAt).toBe('2026-12-04T08:07:00.000Z');

    server.activeWorkoutVersion.mockResolvedValue({
      id: multi.id, revision: 2, activeExerciseId: 'row', activeExerciseUpdatedAt: '2026-12-04T08:07:00.000Z'
    });
    await checkLiveWorkout(live);
    expect(server.setWorkoutFocus).toHaveBeenCalledTimes(1);
  });
});
