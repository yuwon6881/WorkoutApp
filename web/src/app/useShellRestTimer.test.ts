import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { shellTimerSessionId } from './useShellRestTimer';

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
        retainExerciseSwaps: false,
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
