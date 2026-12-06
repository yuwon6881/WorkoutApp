import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import { formatWorkoutLogText, workoutLogFileName } from './workoutExport';

const sampleSession: Session = {
  id: 'session-1',
  templateId: 'template-1',
  programId: null,
  name: 'Upper A',
  note: 'Felt strong',
  active: true,
  startedAt: '2026-12-06T08:00:00.000Z',
  finishedAt: null,
  pausedAt: null,
  pausedSeconds: 0,
  revision: 1,
  volumeKg: null,
  completedSets: 3,
  warmupSets: 1,
  exercises: [
    {
      id: 'ex-1',
      exerciseId: 'bench',
      name: 'Barbell Bench Press',
      position: 0,
      note: 'Pause on chest',
      prescription: [],
      sequenceGroup: '',
      substitutions: [],
      loadModel: 'external',
      progression: null,
      weightBasis: 'total',
      trackingMode: 'reps',
      sets: [
        { id: 's-1', position: 0, weightKg: 40, reps: 8, rpe: null, done: true, warmup: true, resistanceMode: 'external' },
        { id: 's-2', position: 1, weightKg: 80, reps: 8, rpe: 8, rir: '2', done: true, warmup: false, resistanceMode: 'external' },
        { id: 's-3', position: 2, weightKg: 80, reps: 8, rpe: null, done: false, warmup: false, resistanceMode: 'external' }
      ]
    },
    {
      id: 'ex-2',
      exerciseId: 'pullup',
      name: 'Weighted Pull-Up',
      position: 1,
      note: '',
      prescription: [],
      sequenceGroup: '',
      substitutions: [],
      loadModel: 'full_bodyweight',
      progression: null,
      weightBasis: 'total',
      trackingMode: 'reps',
      sets: [
        { id: 's-4', position: 0, weightKg: 10, reps: 6, rpe: 9, rir: '1', done: true, warmup: false, resistanceMode: 'added' }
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
      loadModel: 'reps_only',
      progression: null,
      weightBasis: 'total',
      trackingMode: 'duration',
      sets: [
        { id: 's-5', position: 0, weightKg: null, reps: null, durationSeconds: 65, rpe: null, done: true, warmup: false, resistanceMode: 'reps_only' }
      ]
    }
  ]
};

describe('workout text export', () => {
  it('formats logged sets with loads, reps, duration, effort, and notes while skipping unlogged sets', () => {
    const text = formatWorkoutLogText(sampleSession, 'kg');
    expect(text).toContain('Upper A');
    expect(text).toContain('Note: Felt strong');
    expect(text).toContain('Barbell Bench Press');
    expect(text).toContain('Note: Pause on chest');
    expect(text).toContain('Warm-up 1: 40 kg · 8 reps');
    expect(text).toContain('Set 1: 80 kg · 8 reps · 2 RIR');
    expect(text).not.toContain('Set 2:');
    expect(text).toContain('Weighted Pull-Up');
    expect(text).toContain('Set 1: +10 kg · 6 reps · 1 RIR');
    expect(text).toContain('Plank');
    expect(text).toContain('Set 1: 1:05');
  });

  it('builds a safe filename and reports when no sets were logged', () => {
    expect(workoutLogFileName(sampleSession)).toBe('upper-a-2026-12-06.txt');
    const empty = { ...sampleSession, note: '', exercises: [] };
    expect(formatWorkoutLogText(empty, 'lb')).toContain('No sets logged.');
  });
});
