import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { OfflineRecoveryShell } from './OfflineRecoveryShell';
import { PendingStartBanner } from './PendingStartBanner';
import { WorkoutRecoveryConflict } from './WorkoutRecoveryConflict';

function sampleSession(doneCount = 1, active = true): Session {
  return {
    id: 'session-1',
    templateId: 'tpl-1',
    programId: null,
    name: 'Upper A',
    note: '',
    startedAt: '2026-10-01T10:00:00Z',
    pausedAt: null,
    pausedSeconds: 0,
    finishedAt: active ? null : '2026-10-01T10:45:00Z',
    active,
    revision: 2,
    completedSets: doneCount,
    warmupSets: 0,
    volumeKg: 800,
    exercises: [
      {
        id: 'ex-1',
        exerciseId: 'bench',
        name: 'Barbell Bench Press',
        position: 0,
        note: '',
        prescription: [],
        sets: [
          { id: 's-1', position: 0, weightKg: 80, reps: 8, rir: '2', rpe: 8, warmup: false, done: doneCount >= 1 },
          { id: 's-2', position: 1, weightKg: 80, reps: 8, rir: '2', rpe: 8, warmup: false, done: doneCount >= 2 },
        ],
        sequenceGroup: '',
        substitutions: [],
        progression: null,
      },
    ],
  };
}

function sampleRecovery(overrides: Partial<WorkoutRecoveryRecord> = {}): WorkoutRecoveryRecord {
  const draft = sampleSession(1, true);
  return {
    schemaVersion: 1,
    accountId: 'acc-1',
    displayName: 'Lifter',
    sessionId: draft.id,
    draft,
    serverSession: sampleSession(0, true),
    preferences: { unit: 'kg', theme: 'dark', restSeconds: 90, restAlerts: false },
    activeIndex: 0,
    operations: [{ id: 'op-1', type: 'save', draft, revision: 2, createdAt: '2026-10-01T10:05:00Z' }],
    conflict: false,
    updatedAt: '2026-10-01T10:05:00Z',
    ...overrides,
  };
}

describe('OfflineRecoveryShell', () => {
  const shell = (props: { finished?: boolean; offline?: boolean } = {}) => renderToStaticMarkup(createElement(OfflineRecoveryShell, {
    recovery: sampleRecovery(), offline: true, training: false, finished: false,
    onOpenWorkout: vi.fn(), onReconnect: vi.fn().mockResolvedValue(undefined), workoutContent: null, ...props
  }));

  it('names the saved workout, how far it got and one way in', () => {
    const html = shell();
    expect(html).toContain('Upper A');
    expect(html).toContain('1 of 2 sets done. Saved on this device.');
    expect(html).toContain('Resume workout');
    expect(html).toContain('aria-label="Offline. Try again"');
  });

  it('offers the summary, not the workout, once it is finished', () => {
    const html = shell({ finished: true });
    expect(html).toContain('Syncs when you’re back online.');
    expect(html).toContain('View summary');
    expect(html).not.toContain('Resume workout');
  });

  it('does not call itself offline while the first answer is still on its way', () => {
    expect(shell({ offline: false })).not.toContain('Offline');
  });
});

describe('PendingStartBanner', () => {
  it('distinguishes an expired offline start (410) with export actions and no retry', () => {
    const html = renderToStaticMarkup(createElement(PendingStartBanner, {
      session: sampleSession(2, true),
      unit: 'kg',
      status: 410,
      message: 'This saved workout is too old to sync.',
      online: true,
      busy: false,
      onRetry: vi.fn(),
    }));

    expect(html).toContain('Saved workout expired');
    expect(html).toContain('Copy log');
    expect(html).toContain('Download log');
    expect(html).not.toContain('Retry sync');
  });

  it('offers Retry sync for a recoverable 409 conflict', () => {
    const html = renderToStaticMarkup(createElement(PendingStartBanner, {
      session: sampleSession(1, true),
      unit: 'kg',
      status: 409,
      message: 'Another workout is open.',
      online: true,
      busy: false,
      onRetry: vi.fn(),
    }));

    expect(html).toContain('Workout not synced');
    expect(html).toContain('Retry sync');
    expect(html).toContain('Copy log');
    expect(html).not.toContain('Download log');
  });
});

describe('WorkoutRecoveryConflict', () => {
  it('shows device vs server logged set comparison', () => {
    const html = renderToStaticMarkup(createElement(WorkoutRecoveryConflict, {
      recovery: sampleRecovery({ draft: sampleSession(2, true), serverSession: sampleSession(1, true), conflict: true }),
      online: true,
      onResolve: vi.fn(),
    }));

    expect(html).toContain('Changed on another device');
    expect(html).toContain('This device:');
    expect(html).toContain('2 sets');
    expect(html).toContain('Server:');
    expect(html).toContain('1 set');
    expect(html).toContain('Use server copy');
    expect(html).toContain('Apply on-device copy');
  });

  it('tells a workout discarded elsewhere apart from one saved in history', () => {
    const ended = (finishedAt: string | null) => renderToStaticMarkup(createElement(WorkoutRecoveryConflict, {
      recovery: sampleRecovery({
        draft: sampleSession(2, true), serverSession: { ...sampleSession(1, true), active: false, finishedAt }, conflict: true
      }),
      online: true,
      onResolve: vi.fn(),
    }));

    const discarded = ended(null);
    expect(discarded).toContain('Discarded on another device');
    expect(discarded).toContain('Discard it here too');
    expect(discarded).not.toContain('history');
    expect(ended('2026-10-04T09:00:00.000Z')).toContain('Keep the saved workout');
  });
});
