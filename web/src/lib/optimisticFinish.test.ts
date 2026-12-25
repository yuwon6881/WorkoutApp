import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import { buildOptimisticFinishedSession, reconcileCompletedDetail } from './optimisticFinish';

function makeDraft(overrides: Partial<Session> = {}): Session {
  return {
    id: 'session-1',
    templateId: 'tpl-1',
    programId: 'prog-1',
    name: 'Upper A',
    note: 'Felt strong',
    active: true,
    startedAt: '2026-12-12T06:00:00.000Z',
    finishedAt: null,
    revision: 4,
    exercises: [
      {
        id: 'ex-1',
        exerciseId: 'bench',
        name: 'Bench Press',
        position: 0,
        note: '',
        prescription: [],
        sequenceGroup: '',
        substitutions: [],
        progression: null,
        loadModel: 'external',
        sets: [
          { id: 's-w', position: 0, weightKg: 40, reps: 10, rpe: null, done: true, warmup: true },
          { id: 's-1', position: 1, weightKg: 80, reps: 8, rpe: 8, done: true, warmup: false },
          { id: 's-2', position: 2, weightKg: 80, reps: 8, rpe: 8, done: false, warmup: false }
        ]
      },
      {
        id: 'ex-2',
        exerciseId: 'dip',
        name: 'Weighted Dip',
        position: 1,
        note: '',
        prescription: [],
        sequenceGroup: '',
        substitutions: [],
        progression: null,
        loadModel: 'full_bodyweight',
        sets: [
          { id: 's-3', position: 0, weightKg: 10, systemLoadKg: 80, reps: 6, rpe: 8, done: true, warmup: false }
        ]
      },
      {
        id: 'ex-3',
        exerciseId: 'plank',
        name: 'Plank',
        position: 2,
        note: '',
        prescription: [],
        sequenceGroup: '',
        substitutions: [],
        progression: null,
        loadModel: 'reps_only',
        sets: [
          { id: 's-4', position: 0, weightKg: null, reps: null, durationSeconds: 60, rpe: null, done: true, warmup: false }
        ]
      }
    ],
    volumeKg: null,
    completedSets: 0,
    warmupSets: 0,
    systemVolumeKg: null,
    ...overrides
  };
}

describe('optimisticFinish', () => {
  it('builds a finished summary matching server set and volume accounting', () => {
    const finishedAt = '2026-12-12T06:45:00.000Z';
    const optimistic = buildOptimisticFinishedSession(makeDraft(), finishedAt);

    expect(optimistic.active).toBe(false);
    expect(optimistic.finishedAt).toBe(finishedAt);
    expect(optimistic.completedSets).toBe(3);
    expect(optimistic.warmupSets).toBe(1);
    expect(optimistic.volumeKg).toBe(640);
    expect(optimistic.systemVolumeKg).toBe(480);
    expect(optimistic.exercises).toHaveLength(3);
  });

  it('keeps volume null when only timed or loadless sets were logged', () => {
    const draft = makeDraft({
      exercises: [makeDraft().exercises[2]]
    });
    const optimistic = buildOptimisticFinishedSession(draft, '2026-12-12T06:45:00.000Z');
    expect(optimistic.completedSets).toBe(1);
    expect(optimistic.volumeKg).toBeNull();
    expect(optimistic.systemVolumeKg).toBeNull();
  });

  it('excludes external assisted machines from volume', () => {
    const assisted = {
      ...makeDraft().exercises[0],
      id: 'ex-assist',
      name: 'Assisted Dip Machine',
      loadModel: 'external' as const,
      sets: [{ id: 'sa-1', position: 0, weightKg: 40, reps: 10, rpe: 8, done: true, warmup: false, resistanceMode: 'external' as const }]
    };
    const optimistic = buildOptimisticFinishedSession(makeDraft({ exercises: [assisted] }), '2026-12-12T06:45:00.000Z');
    expect(optimistic.completedSets).toBe(1);
    expect(optimistic.volumeKg).toBeNull();
    expect(optimistic.systemVolumeKg).toBeNull();
  });

  it('upgrades an open optimistic completion modal in place when server data arrives', () => {
    const optimistic = buildOptimisticFinishedSession(makeDraft(), '2026-12-12T06:45:00.000Z');
    const authoritative = { ...optimistic, revision: 5, prCount: 2 };
    expect(reconcileCompletedDetail(optimistic, authoritative, true)).toBe(authoritative);
  });

  it('does not reopen a completion modal the user already dismissed', () => {
    const authoritative = { ...buildOptimisticFinishedSession(makeDraft(), '2026-12-12T06:45:00.000Z'), prCount: 1 };
    expect(reconcileCompletedDetail(null, authoritative, true)).toBeNull();
  });

  it('does not replace a different session detail the user opened while sync finished', () => {
    const other = makeDraft({ id: 'older-session', active: false });
    const authoritative = buildOptimisticFinishedSession(makeDraft({ id: 'session-1' }), '2026-12-12T06:45:00.000Z');
    expect(reconcileCompletedDetail(other, authoritative, true)).toBe(other);
  });

  it('opens the modal for non-optimistic finishes such as post-reload background sync', () => {
    const authoritative = buildOptimisticFinishedSession(makeDraft(), '2026-12-12T06:45:00.000Z');
    expect(reconcileCompletedDetail(null, authoritative, false)).toBe(authoritative);
  });
});
