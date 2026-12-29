import { describe, expect, it } from 'vitest';
import { planOutdated } from './preparedWorkout';
import type { Session, Template } from '../types';
import { preparedSessionToPreview } from './preparedWorkoutPreview';
import { summarizeSets } from './setSummary';
import { estimateWorkoutMinutes } from './workoutEstimate';

it('says why a saved plan is out of date without assuming missing offline versions changed', () => {
  const key = JSON.stringify([{ history: 'a' }, 1, 'gym']);
  expect(planOutdated(key, { gymId: 'gym', history: 'b' })).toBe('history');
  expect(planOutdated(key, { gymId: 'gym', history: 'a' })).toBeNull();
  expect(planOutdated(key, {})).toBeNull();
  expect(planOutdated('legacy', { gymId: 'gym', history: 'a' })).toBeNull();
  expect(planOutdated(key, { gymId: 'hotel', history: 'b' })).toBe('gym');
});

const preparedSession: Session = {
  id: 'prepared-1',
  templateId: 'template-1',
  programId: null,
  name: 'Push day',
  note: '',
  active: true,
  startedAt: '2026-12-06T08:00:00.000Z',
  finishedAt: null,
  pausedAt: null,
  pausedSeconds: 0,
  revision: 1,
  volumeKg: null,
  completedSets: 0,
  warmupSets: 0,
  exercises: [
    {
      id: 'ex-1',
      exerciseId: 'bench',
      name: 'Barbell Bench Press',
      position: 0,
      note: 'Controlled descent',
      restSeconds: 120,
      sequenceGroup: 'A1',
      substitutions: [],
      loadModel: 'external',
      progression: null,
      weightBasis: 'total',
      trackingMode: 'reps',
      prescription: [
        { repMin: 8, repMax: 8, targetRpe: null, restSeconds: 60, tempo: null, loadText: null, notes: null, warmup: true, repsText: null, restText: null, rir: null, repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted' },
        { repMin: 6, repMax: 8, targetRpe: 8, restSeconds: 120, tempo: null, loadText: null, notes: null, warmup: false, repsText: null, restText: null, rir: '2', repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted' },
        { repMin: 6, repMax: 8, targetRpe: 8, restSeconds: 120, tempo: null, loadText: null, notes: null, warmup: false, repsText: null, restText: null, rir: '2', repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted' }
      ],
      sets: [
        { id: 's-1', position: 0, weightKg: null, reps: 8, rpe: null, done: false, warmup: true, resistanceMode: 'bodyweight' },
        { id: 's-2', position: 1, weightKg: 80, reps: 6, rpe: 8, rir: '2', done: false, warmup: false, resistanceMode: 'external' },
        { id: 's-3', position: 2, weightKg: 80, reps: 6, rpe: 8, rir: '2', done: false, warmup: false, resistanceMode: 'external' }
      ]
    },
    {
      id: 'ex-2',
      exerciseId: null,
      name: 'Dead Hang',
      position: 1,
      note: '',
      restSeconds: 90,
      sequenceGroup: '',
      substitutions: [],
      loadModel: 'reps_only',
      progression: null,
      weightBasis: 'total',
      trackingMode: 'duration',
      prescription: [
        { repMin: 45, repMax: 45, targetRpe: null, restSeconds: 90, tempo: null, loadText: null, notes: null, warmup: false, repsText: '45 sec', restText: null, rir: null, repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted' }
      ],
      sets: [
        { id: 's-4', position: 0, weightKg: null, reps: null, durationSeconds: null, rpe: null, done: false, warmup: false, resistanceMode: 'reps_only' }
      ]
    }
  ]
};

describe('prepared workout offline preview', () => {
  it('preserves reps, pre-filled loads, warm-ups, rests, supersets and timed exercises without catalog data', () => {
    const model = preparedSessionToPreview(preparedSession, 'kg', []);
    expect(model.day.exercises).toHaveLength(2);
    const [bench, hang] = model.day.exercises;
    expect(bench.restSeconds).toBe(120);
    expect(bench.sequenceGroup).toBe('A1');
    const benchLines = summarizeSets(bench.sets, true, model.setLoads.get(bench.lineId), false);
    expect(benchLines).toEqual([
      { count: 1, warmup: true, target: '8', load: null },
      { count: 2, warmup: false, target: '6–8 · 2 RIR', load: '80 kg' }
    ]);
    expect(model.exercises.some(item => item.id === hang.exerciseId && item.trackingMode === 'duration')).toBe(true);
    const hangLines = summarizeSets(hang.sets, true, model.setLoads.get(hang.lineId), true);
    expect(hangLines).toEqual([{ count: 1, warmup: false, target: '45 sec', load: null }]);
    expect(estimateWorkoutMinutes(model.day.exercises, 90, model.exercises)).toBeGreaterThanOrEqual(5);
  });
});

it('says where the day stands in the plan from the plan’s own copy, and leaves it out without one', () => {
  const template = { week: 3, phaseWeek: 2, block: 'Block 1', phase: 'Hypertrophy', focus: 'Chest', note: 'Take it easy' } as Template;
  expect(preparedSessionToPreview(preparedSession, 'kg', [], template).day)
    .toMatchObject({ week: 3, phaseWeek: 2, block: 'Block 1', phase: 'Hypertrophy', focus: 'Chest', notes: 'Take it easy', name: 'Push day' });
  expect(preparedSessionToPreview(preparedSession, 'kg', []).day).toMatchObject({ block: null, focus: null, notes: null });
});
