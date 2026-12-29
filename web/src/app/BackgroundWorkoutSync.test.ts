import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import type { RecoveryDrainHandlers } from '../lib/workoutOutbox';

const mocks = vi.hoisted(() => ({
  schedule: vi.fn(),
  retry: vi.fn(),
  drainWorkoutOutbox: vi.fn()
}));

vi.mock('react', () => ({
  useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn
}));
vi.mock('../components/useWorkoutDrainSchedule', () => ({
  useWorkoutDrainSchedule: mocks.schedule
}));
vi.mock('./useBackgroundSyncRetry', () => ({
  useBackgroundSyncRetry: mocks.retry
}));
vi.mock('../lib/workoutOutbox', () => ({
  drainWorkoutOutbox: mocks.drainWorkoutOutbox
}));

const { default: BackgroundWorkoutSync } = await import('./BackgroundWorkoutSync');

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 'session-1',
    templateId: 'tpl-1',
    programId: 'prog-1',
    name: 'Upper',
    note: '',
    active: true,
    startedAt: '2026-12-12T06:00:00.000Z',
    finishedAt: null,
    revision: 2,
    exercises: [],
    volumeKg: null,
    completedSets: 1,
    warmupSets: 0,
    ...overrides
  };
}

function pendingFinishRecovery(overrides: Partial<WorkoutRecoveryRecord> = {}): WorkoutRecoveryRecord {
  const base = session();
  return {
    schemaVersion: 1,
    accountId: 'account-1',
    displayName: 'Lifter',
    sessionId: 'session-1',
    draft: base,
    serverSession: base,
    preferences: { unit: 'kg', theme: 'dark', restAlerts: false },
    activeIndex: 0,
    operations: [
      { id: 'op-save', type: 'save', draft: base, revision: null, createdAt: '2026-12-12T06:45:00.000Z' },
      { id: 'op-finish', type: 'finish', finishedAt: '2026-12-12T06:45:00.000Z', revision: null, createdAt: '2026-12-12T06:45:00.000Z' }
    ],
    conflict: false,
    updatedAt: '2026-12-12T06:45:00.000Z',
    ...overrides
  };
}

describe('BackgroundWorkoutSync', () => {
  beforeEach(() => vi.clearAllMocks());

  it('schedules immediate background drain for an online-started workout with a pending finish', async () => {
    const recovery = pendingFinishRecovery();
    const setRecovery = vi.fn();
    const setActiveWorkout = vi.fn();
    const onFinished = vi.fn(async () => undefined);
    const onFinishReview = vi.fn();
    const onConflict = vi.fn();
    const app = {
      data: { activeWorkout: null },
      recovery,
      unconfirmed: false,
      offline: false,
      queue: { push: vi.fn() },
      isAccountCurrent: () => true,
      setRecovery,
      setActiveWorkout
    } as never;

    BackgroundWorkoutSync({ app, onFinished, onPlanChange: vi.fn(), onFinishReview, onConflict });

    expect(mocks.schedule).toHaveBeenCalledTimes(1);
    const scheduleArgs = mocks.schedule.mock.calls[0][0];
    expect(scheduleArgs.recovery).toBe(recovery);
    expect(scheduleArgs.immediate).toBe(true);
    expect(scheduleArgs.online).toBe(true);

    // A finish the server fails to take is sent again by the retry watcher, through the queue.
    const retryArgs = mocks.retry.mock.calls[0][0];
    expect(retryArgs.enabled).toBe(true);
    expect(retryArgs.queue).toBe((app as { queue: unknown }).queue);
    retryArgs.retry();
    expect((app as { queue: { push: ReturnType<typeof vi.fn> } }).queue.push).toHaveBeenCalledWith('workout', scheduleArgs.drain);

    const savedIntermediate = session({ revision: 3 });
    const finished = session({ revision: 4, active: false, finishedAt: '2026-12-12T06:45:00.000Z', prCount: 1 });
    mocks.drainWorkoutOutbox.mockImplementationOnce(async (_acc: string, _sid: string, _get: () => Session, handlers: RecoveryDrainHandlers) => {
      handlers.onSaved(savedIntermediate, pendingFinishRecovery({ operations: [recovery.operations[1]] }));
      await handlers.onFinished(finished);
    });

    await scheduleArgs.drain();

    // Intermediate save while finish is still queued must not resurrect activeWorkout on the home screen.
    expect(setActiveWorkout).not.toHaveBeenCalledWith(savedIntermediate);
    expect(setRecovery).toHaveBeenLastCalledWith(null);
    expect(setActiveWorkout).toHaveBeenLastCalledWith(null);
    expect(onFinished).toHaveBeenCalledWith(finished, { background: true });
  });

  it('does not retry a finish waiting on a conflict review or a connection', () => {
    const base = {
      data: { activeWorkout: null },
      unconfirmed: false,
      queue: { push: vi.fn() },
      isAccountCurrent: () => true,
      setRecovery: vi.fn(),
      setActiveWorkout: vi.fn()
    };
    BackgroundWorkoutSync({ app: { ...base, offline: false, recovery: pendingFinishRecovery({ conflict: true }) } as never,
      onFinished: vi.fn(), onPlanChange: vi.fn() });
    BackgroundWorkoutSync({ app: { ...base, offline: true, recovery: pendingFinishRecovery() } as never,
      onFinished: vi.fn(), onPlanChange: vi.fn() });
    expect(mocks.retry.mock.calls.map(([args]) => args.enabled)).toEqual([false, false]);
  });

  it('forwards finish review and conflict events so the shell can reopen the workout', async () => {
    const recovery = pendingFinishRecovery();
    const setRecovery = vi.fn();
    const setActiveWorkout = vi.fn();
    const onFinishReview = vi.fn();
    const onConflict = vi.fn();
    const app = {
      data: { activeWorkout: null },
      recovery,
      unconfirmed: false,
      offline: false,
      queue: { push: vi.fn() },
      isAccountCurrent: () => true,
      setRecovery,
      setActiveWorkout
    } as never;

    BackgroundWorkoutSync({ app, onFinished: vi.fn(), onPlanChange: vi.fn(), onFinishReview, onConflict });
    const { drain } = mocks.schedule.mock.calls[0][0];

    const remote = session({ revision: 3 });
    const nextRecord = pendingFinishRecovery({ operations: [] });
    const conflictRecord = pendingFinishRecovery({ conflict: true });
    mocks.drainWorkoutOutbox.mockImplementationOnce(async (_acc: string, _sid: string, _get: () => Session, handlers: RecoveryDrainHandlers) => {
      handlers.onFinishReview?.(remote, nextRecord);
      handlers.onConflict(conflictRecord, remote);
    });

    await drain();

    expect(onFinishReview).toHaveBeenCalledWith(remote);
    expect(onConflict).toHaveBeenCalledWith(conflictRecord);
  });

  it('says what became of a workout whose plan was changed or closed elsewhere', async () => {
    const heard = async (saved: Session, record: WorkoutRecoveryRecord) => {
      mocks.schedule.mockClear();
      const onPlanChange = vi.fn();
      BackgroundWorkoutSync({
        app: {
          data: { activeWorkout: null }, recovery: record, unconfirmed: false, offline: false, queue: { push: vi.fn() },
          isAccountCurrent: () => true, setRecovery: vi.fn(), setActiveWorkout: vi.fn()
        } as never, onFinished: vi.fn(), onPlanChange
      });
      mocks.drainWorkoutOutbox.mockImplementationOnce(async (_acc: string, _sid: string, _get: () => Session, handlers: RecoveryDrainHandlers) =>
        handlers.onSaved(saved, record));
      await mocks.schedule.mock.calls[0][0].drain();
      return onPlanChange.mock.calls.map(([change]) => change);
    };
    const open = pendingFinishRecovery({ operations: [], pendingStart: false });

    expect(await heard(session(), open)).toEqual([]);
    expect(await heard(session({ planChanges: ['Row'] }), open)).toEqual(['ask']);
    expect(await heard(session({ planChanges: ['Row'] }), pendingFinishRecovery())).toEqual(['kept']);
    expect(await heard(session({ templateId: null, programId: null }), open)).toEqual(['separate']);
  });
});
