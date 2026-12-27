import { describe, expect, it } from 'vitest';
import type { Bootstrap, Session } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { openWorkoutKnown, shellTimerSessionId, workoutSyncMeta } from './useShellRestTimer';

const session = (overrides: Partial<Session> = {}): Session => ({
  id: 'session-1',
  templateId: null,
  programId: null,
  name: 'Upper',
  note: '',
  startedAt: '2026-12-09T07:00:00.000Z',
  finishedAt: null,
  pausedAt: null,
  pausedSeconds: 0,
  active: true,
  revision: 1,
  exercises: [],
  volumeKg: 0,
  completedSets: 0,
  warmupSets: 0,
  ...overrides
});

const recovery = (overrides: Partial<WorkoutRecoveryRecord> = {}): WorkoutRecoveryRecord => ({
  schemaVersion: 1,
  accountId: 'account-1',
  displayName: 'Test',
  sessionId: 'session-1',
  draft: session(),
  serverSession: session(),
  preferences: { unit: 'kg', restSeconds: 90, restAlerts: true, theme: 'dark', trackRir: true },
  activeIndex: 0,
  operations: [],
  conflict: false,
  updatedAt: '2026-12-09T07:05:00.000Z',
  ...overrides
});

describe('shellTimerSessionId', () => {
  it('returns the active workout session id while training', () => {
    const active = recovery();
    expect(shellTimerSessionId(null, active, active.draft)).toBe('session-1');
  });

  it('clears the timer session once an offline finish is queued', () => {
    const finishedOffline = recovery({
      operations: [{
        id: 'op-finish',
        type: 'finish',
        finishedAt: '2026-12-09T07:30:00.000Z',
        revision: null,
        createdAt: '2026-12-09T07:30:00.000Z'
      }]
    });
    expect(shellTimerSessionId(null, finishedOffline, finishedOffline.draft)).toBeNull();
  });

  it('clears the timer session when a conflicted workout is no longer active on the server', () => {
    const conflicted = recovery({
      conflict: true,
      serverSession: session({ active: false })
    });
    expect(shellTimerSessionId(null, conflicted, conflicted.draft)).toBeNull();
  });
});

describe('workoutSyncMeta', () => {
  const origin = 'https://workout.example';

  it('lets the Android service follow a workout the server has', () => {
    expect(workoutSyncMeta(null, session({ revision: 4 }), origin, 'kg')).toEqual({ origin, revision: 4, unit: 'kg' });
    expect(workoutSyncMeta(recovery({ pendingStart: false }), session(), origin, 'lb')).toEqual({ origin, revision: 1, unit: 'lb' });
  });

  it('keeps it from asking about a workout started offline, which the server would call finished', () => {
    expect(workoutSyncMeta(recovery({ pendingStart: true }), session(), origin, 'kg')).toBeNull();
    // Another workout's waiting start says nothing about this one.
    expect(workoutSyncMeta(recovery({ sessionId: 'session-2', pendingStart: true }), session(), origin, 'kg')).not.toBeNull();
  });
});

describe('openWorkoutKnown', () => {
  const opening = { data: null, recovery: null, loading: true, unconfirmed: false, signedOut: false };
  const summary = { account: { id: 'account-1' }, activeWorkout: null } as unknown as Bootstrap;

  it('says nothing while the app is still opening, so the workout it reopens keeps its notification', () => {
    expect(openWorkoutKnown(opening)).toBe(false);
    // The Overview shown from this device knows nothing of a workout left open since.
    expect(openWorkoutKnown({ ...opening, data: summary, unconfirmed: true })).toBe(false);
  });

  it('is settled by the workout on this device, the server, a failed read or signing out', () => {
    expect(openWorkoutKnown({ ...opening, recovery: recovery() })).toBe(true);
    expect(openWorkoutKnown({ ...opening, data: summary })).toBe(true);
    expect(openWorkoutKnown({ ...opening, loading: false })).toBe(true);
    expect(openWorkoutKnown({ ...opening, signedOut: true })).toBe(true);
  });
});
