import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';

const mocks = vi.hoisted(() => ({
  api: { startPreparedWorkout: vi.fn(), saveWorkout: vi.fn(), patchWorkoutSet: vi.fn(), mutateWorkoutRest: vi.fn(), adjustWorkoutDuration: vi.fn(), finishWorkout: vi.fn(), getWorkout: vi.fn() },
  record: null as unknown
}));

vi.mock('./api', () => ({
  ApiError: class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } get conflict() { return this.status === 409; } },
  api: mocks.api
}));

vi.mock('./workoutRecovery', async () => {
  const { collapseSetPatchPrefix } = await import('./workoutRecoveryComparison');
  return {
    getRecovery: vi.fn(async () => mocks.record),
    sameWorkoutEdits: (left: Session, right: Session) => JSON.stringify({ ...left, revision: 0 }) === JSON.stringify({ ...right, revision: 0 }),
    setConflict: vi.fn(),
    clearRecovery: vi.fn(),
    collapseRejectedSetPatch: vi.fn(async (_accountId: string, _sessionId: string, operationId: string) => {
      const record = mocks.record as import('./workoutRecovery').WorkoutRecoveryRecord;
      if (record.operations[0]?.id !== operationId || record.operations[0].type !== 'setPatch') return null;
      record.operations = collapseSetPatchPrefix(record.operations, record.draft, '2026-09-21T08:05:00.000Z');
      return record;
    }),
    acknowledgePreparedStart: vi.fn(async () => {
      const record = mocks.record as { pendingStart: boolean };
      record.pendingStart = false;
      return record;
    }),
    withRecoveryLock: vi.fn(async (_accountId: string, _sessionId: string, action: () => Promise<void>) => action()),
    bindOperation: vi.fn(async (_accountId: string, operationId: string, revision: number, expectedGeneration?: string | null) => {
      const record = mocks.record as { operations: Array<{ id: string; type: string; revision: number | null; expectedGeneration?: string | null }> };
      const operation = record.operations.find(item => item.id === operationId)!;
      operation.revision = revision;
      if (operation.type === 'rest' && expectedGeneration !== undefined) operation.expectedGeneration = expectedGeneration;
      return record;
    }),
    acknowledgeOperation: vi.fn(async (_accountId: string, operationId: string, saved: Session) => {
      const record = mocks.record as { operations: Array<{ id: string }>; serverSession: Session };
      record.operations = record.operations.filter(item => item.id !== operationId);
      record.serverSession = saved;
      return record;
    })
  };
});

import { drainWorkoutOutbox } from './workoutOutbox';
import { ApiError, api } from './api';

const session: Session = {
  id: 'workout-1', templateId: null, programId: null, name: 'Workout', note: '', active: true,
  startedAt: '2026-09-21T08:00:00.000Z', finishedAt: null, pausedAt: null, pausedSeconds: 0, revision: 12,
  exercises: [], volumeKg: null, completedSets: 0, warmupSets: 0
};

describe('durable workout operation replay', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.record = {
      schemaVersion: 1, accountId: 'account-1', displayName: 'User', sessionId: session.id,
      draft: session, serverSession: session, preferences: { unit: 'kg', theme: 'dark', restAlerts: false },
      activeIndex: 0, conflict: false,
      operations: [{ id: 'mutation-1', type: 'setPatch', setId: 'set-1', patch: { done: true }, revision: null, createdAt: '2026-09-21T08:01:00.000Z' }]
    };
  });

  it('retries the same offline start before sending edits against the server revision', async () => {
    const record = mocks.record as import('./workoutRecovery').WorkoutRecoveryRecord;
    record.pendingStart = true;
    record.unansweredStart = 'start-1';
    const saved = { ...session, revision: 13 };
    mocks.api.startPreparedWorkout.mockRejectedValueOnce(new Error('start reply lost')).mockResolvedValueOnce(saved);
    mocks.api.patchWorkoutSet.mockResolvedValueOnce({ ...saved, revision: 14 });
    let baseline = session;
    const handlers = { onSaved: (next: Session) => { baseline = next; }, onFinished: vi.fn(), onConflict: vi.fn() };

    await expect(drainWorkoutOutbox('account-1', session.id, () => baseline, handlers)).rejects.toThrow('start reply lost');
    expect(record.pendingStart).toBe(true);
    expect(mocks.api.patchWorkoutSet).not.toHaveBeenCalled();
    await drainWorkoutOutbox('account-1', session.id, () => baseline, handlers);
    expect(mocks.api.startPreparedWorkout.mock.calls).toEqual([
      [session.id, session.startedAt, 'start-1'], [session.id, session.startedAt, 'start-1']]);
    expect(mocks.api.patchWorkoutSet).toHaveBeenCalledWith(session.id, 'set-1', { done: true, revision: 13, mutationId: 'mutation-1' });
    expect(record.pendingStart).toBe(false);
  });

  it('releases a rejected program finish for a fresh review while keeping the saved workout active', async () => {
    const record = mocks.record as import('./workoutRecovery').WorkoutRecoveryRecord;
    record.operations = [{ id: 'finish-1', type: 'finish', revision: 12, finishedAt: '2026-09-21T08:20:00Z',
      createdAt: '2026-09-21T08:20:00Z',
      planUpdate: { scope: 'program', changesHash: 'before', programRevision: 1, dayRevisions: { day: 2 } } }];
    mocks.api.finishWorkout.mockRejectedValue(new ApiError('A program day changed', 409));
    mocks.api.getWorkout.mockResolvedValue(session);
    const onFinishReview = vi.fn();
    const onConflict = vi.fn();
    await drainWorkoutOutbox('account-1', session.id, () => session,
      { onSaved: vi.fn(), onFinished: vi.fn(), onConflict, onFinishReview });
    expect(record.operations).toHaveLength(0);
    expect(onFinishReview).toHaveBeenCalledWith(session, record);
    expect(onConflict).not.toHaveBeenCalled();
  });

  it('replays a finish queued by an older build without its retired swap flag', async () => {
    const record = mocks.record as import('./workoutRecovery').WorkoutRecoveryRecord;
    // Builds before the flag was removed stored it on every queued finish.
    const legacyFinish = { id: 'finish-1', type: 'finish', revision: 12, finishedAt: '2026-09-21T08:20:00Z',
      createdAt: '2026-09-21T08:20:00Z', retainExerciseSwaps: true };
    record.operations = [legacyFinish as unknown as import('./workoutRecovery').WorkoutOperation];
    const finished = { ...session, active: false, finishedAt: '2026-09-21T08:20:00Z', revision: 13 };
    mocks.api.finishWorkout.mockResolvedValue(finished);
    const onFinished = vi.fn();
    await drainWorkoutOutbox('account-1', session.id, () => session, { onSaved: vi.fn(), onFinished, onConflict: vi.fn() });
    expect(mocks.api.finishWorkout).toHaveBeenCalledWith(session.id,
      { revision: 12, mutationId: 'finish-1', finishedAt: '2026-09-21T08:20:00Z' });
    expect(onFinished).toHaveBeenCalledWith(finished);
  });

  it('persists one fixed revision and mutation identity across an uncertain set-patch retry', async () => {
    vi.mocked(api.patchWorkoutSet).mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValueOnce({ ...session, revision: 13 });
    const handlers = { onSaved: vi.fn(), onFinished: vi.fn(), onConflict: vi.fn() };

    await expect(drainWorkoutOutbox('account-1', session.id, () => session, handlers)).rejects.toThrow('connection lost');
    expect(api.patchWorkoutSet).toHaveBeenNthCalledWith(1, session.id, 'set-1', { done: true, revision: 12, mutationId: 'mutation-1' });
    expect((mocks.record as { operations: Array<{ revision: number | null }> }).operations[0].revision).toBe(12);

    await drainWorkoutOutbox('account-1', session.id, () => session, handlers);
    expect(api.patchWorkoutSet).toHaveBeenNthCalledWith(2, session.id, 'set-1', { done: true, revision: 12, mutationId: 'mutation-1' });
    expect((mocks.record as { operations: unknown[] }).operations).toHaveLength(0);
    expect(handlers.onSaved).toHaveBeenCalledOnce();
  });

  it('replays setPatch with attached rest mutation', async () => {
    (mocks.record as { operations: unknown[] }).operations = [{
      id: 'mutation-rest-1',
      type: 'setPatch',
      setId: 'set-1',
      patch: { done: true },
      rest: { revision: 12, action: 'start', seconds: 90, generation: 'gen-1' },
      revision: null,
      createdAt: '2026-09-21T08:01:00.000Z'
    }];
    vi.mocked(api.patchWorkoutSet).mockRejectedValueOnce(new Error('rest response lost'))
      .mockResolvedValueOnce({ ...session, revision: 13 });
    const handlers = { onSaved: vi.fn(), onFinished: vi.fn(), onConflict: vi.fn() };

    await expect(drainWorkoutOutbox('account-1', session.id, () => session, handlers)).rejects.toThrow('rest response lost');
    await drainWorkoutOutbox('account-1', session.id, () => session, handlers);
    expect(vi.mocked(api.patchWorkoutSet).mock.calls[1]).toEqual(vi.mocked(api.patchWorkoutSet).mock.calls[0]);
    expect(api.patchWorkoutSet).toHaveBeenCalledWith(session.id, 'set-1', {
      done: true,
      rest: { revision: 12, action: 'start', seconds: 90, generation: 'gen-1' },
      revision: 12,
      mutationId: 'mutation-rest-1'
    });
    expect((mocks.record as { operations: unknown[] }).operations).toHaveLength(0);
    expect(handlers.onSaved).toHaveBeenCalledOnce();
  });

  it('replays standalone rest mutation against the rest the server holds', async () => {
    const withRest: Session = { ...session, rest: { generation: 'gen-0', status: 'running', deadlineUtc: '2026-09-21T08:03:00.000Z', pausedRemainingMs: null, durationMs: 90000, originDeviceId: null } };
    (mocks.record as { operations: unknown[] }).operations = [{
      id: 'mutation-rest-2',
      type: 'rest',
      rest: { revision: 12, action: 'extend', seconds: 30, generation: 'gen-1' },
      revision: null,
      createdAt: '2026-09-21T08:02:00.000Z'
    }];
    vi.mocked(api.mutateWorkoutRest).mockResolvedValueOnce({ ...withRest, revision: 13 });
    (mocks.record as { serverSession: Session }).serverSession = withRest;
    const handlers = { onSaved: vi.fn(), onFinished: vi.fn(), onConflict: vi.fn() };

    await drainWorkoutOutbox('account-1', session.id, () => withRest, handlers);
    expect(api.mutateWorkoutRest).toHaveBeenCalledWith(session.id, {
      revision: 12,
      action: 'extend',
      seconds: 30,
      generation: 'gen-1',
      expectedGeneration: 'gen-0',
      mutationId: 'mutation-rest-2'
    });
    expect((mocks.record as { operations: unknown[] }).operations).toHaveLength(0);
    expect(handlers.onSaved).toHaveBeenCalledOnce();
  });

  it('recovers from an out-of-order 400 setPatch by collapsing into a full save and keeping its rest', async () => {
    const record = mocks.record as import('./workoutRecovery').WorkoutRecoveryRecord;
    record.operations = [
      { id: 'patch-2', type: 'setPatch', setId: 'set-2', patch: { done: true },
        rest: { revision: 12, action: 'start', seconds: 90, generation: 'gen-1' }, revision: null, createdAt: '2026-09-21T08:01:00.000Z' },
      { id: 'patch-1', type: 'setPatch', setId: 'set-1', patch: { done: true }, revision: null, createdAt: '2026-09-21T08:01:01.000Z' }
    ];
    mocks.api.patchWorkoutSet.mockRejectedValueOnce(new ApiError('Log or remove the earlier sets in this exercise first.', 400));
    let baseline = session;
    mocks.api.saveWorkout.mockResolvedValueOnce({ ...session, revision: 13 });
    mocks.api.mutateWorkoutRest.mockResolvedValueOnce({ ...session, revision: 14 });
    const handlers = { onSaved: vi.fn((saved: Session) => { baseline = saved; }), onFinished: vi.fn(), onConflict: vi.fn() };

    await drainWorkoutOutbox('account-1', session.id, () => baseline, handlers);
    expect(mocks.api.saveWorkout).toHaveBeenCalledOnce();
    expect(mocks.api.mutateWorkoutRest).toHaveBeenCalledWith(session.id, expect.objectContaining({
      action: 'start', seconds: 90, generation: 'gen-1', revision: 13
    }));
    expect(record.operations).toHaveLength(0);
  });

  it('recovers a pending finish blocked behind an out-of-order 400 setPatch without replaying stale rests', async () => {
    const record = mocks.record as import('./workoutRecovery').WorkoutRecoveryRecord;
    record.operations = [
      { id: 'patch-2', type: 'setPatch', setId: 'set-2', patch: { done: true },
        rest: { revision: 12, action: 'start', seconds: 90, generation: 'gen-1' }, revision: 12, createdAt: '2026-09-21T08:01:00.000Z' },
      { id: 'finish-1', type: 'finish', finishedAt: '2026-09-21T08:30:00.000Z', revision: null, createdAt: '2026-09-21T08:30:00.000Z' }
    ];
    mocks.api.patchWorkoutSet.mockRejectedValueOnce(new ApiError('Log or remove the earlier sets in this exercise first.', 400));
    let baseline = session;
    const saved = { ...session, revision: 13 };
    const finished = { ...saved, active: false, finishedAt: '2026-09-21T08:30:00.000Z', revision: 14 };
    mocks.api.saveWorkout.mockResolvedValueOnce(saved);
    mocks.api.finishWorkout.mockResolvedValueOnce(finished);
    const onFinished = vi.fn();
    const handlers = { onSaved: vi.fn((next: Session) => { baseline = next; }), onFinished, onConflict: vi.fn() };

    await drainWorkoutOutbox('account-1', session.id, () => baseline, handlers);
    expect(mocks.api.saveWorkout).toHaveBeenCalledOnce();
    expect(mocks.api.mutateWorkoutRest).not.toHaveBeenCalled();
    expect(mocks.api.finishWorkout).toHaveBeenCalledWith(session.id, {
      revision: 13, mutationId: 'finish-1', finishedAt: '2026-09-21T08:30:00.000Z'
    });
    expect(onFinished).toHaveBeenCalledWith(finished);
  });

  it('freezes expectedGeneration on rest operations so lost-response retries match the original receipt', async () => {
    const record = mocks.record as import('./workoutRecovery').WorkoutRecoveryRecord;
    record.operations = [
      { id: 'rest-1', type: 'rest', rest: { revision: 12, action: 'extend', seconds: 30, generation: 'gen-2' }, revision: null, createdAt: '2026-09-21T08:02:00.000Z' }
    ];
    let baseline: Session = { ...session, rest: { generation: 'gen-1', status: 'running', deadlineUtc: '2026-09-21T08:03:30.000Z', pausedRemainingMs: null, durationMs: 90_000, originDeviceId: null } };
    record.serverSession = baseline;
    mocks.api.mutateWorkoutRest.mockRejectedValueOnce(new Error('network drop'));
    const handlers = { onSaved: vi.fn((next: Session) => { baseline = next; }), onFinished: vi.fn(), onConflict: vi.fn() };

    await expect(drainWorkoutOutbox('account-1', session.id, () => baseline, handlers)).rejects.toThrow('network drop');

    // Even if currentServer refreshes to gen-2 before retry, the bound rest op replays gen-1.
    baseline = { ...baseline, revision: 13, rest: { ...baseline.rest!, generation: 'gen-2' } };
    mocks.api.mutateWorkoutRest.mockResolvedValueOnce(baseline);
    await drainWorkoutOutbox('account-1', session.id, () => baseline, handlers);
    expect(mocks.api.mutateWorkoutRest).toHaveBeenLastCalledWith(session.id, expect.objectContaining({
      expectedGeneration: 'gen-1', revision: 12, mutationId: 'rest-1'
    }));
  });

  it('drains queued duration adjustment operations', async () => {
    const record = mocks.record as import('./workoutRecovery').WorkoutRecoveryRecord;
    record.operations = [
      { id: 'dur-1', type: 'duration', durationSeconds: 6300, occurredAt: '2026-09-21T11:00:00.000Z', revision: null, createdAt: '2026-09-21T11:00:00.000Z' }
    ];
    let baseline = session;
    const saved = { ...session, pausedSeconds: 4500, revision: 13 };
    mocks.api.adjustWorkoutDuration.mockResolvedValueOnce(saved);
    const handlers = { onSaved: vi.fn((next: Session) => { baseline = next; }), onFinished: vi.fn(), onConflict: vi.fn() };

    await drainWorkoutOutbox('account-1', session.id, () => baseline, handlers);
    expect(mocks.api.adjustWorkoutDuration).toHaveBeenCalledWith(session.id, {
      revision: 12, mutationId: 'dur-1', durationSeconds: 6300, occurredAt: '2026-09-21T11:00:00.000Z'
    });
    expect(record.operations).toHaveLength(0);
  });
});
