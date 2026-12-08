import { describe, expect, it } from 'vitest';
import type { DraftExercise, SetPrescription, Template } from '../types';
import { nextWorkoutPlan, plannedWorkingTarget } from './nextWorkoutPlan';

function set(overrides: Partial<SetPrescription> = {}): SetPrescription {
  return {
    repMin: 8, repMax: 10, targetRpe: null, restSeconds: 120, tempo: null, loadText: null, notes: null,
    repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted', repsText: null, restText: null,
    rir: '2', warmup: false, ...overrides
  } as SetPrescription;
}

function exercise(id: string, name: string, position: number, sets: SetPrescription[] = [set(), set(), set()]) {
  return { id, exerciseId: id, sourceName: name, name, note: '', position, sets, sequenceGroup: '', substitutions: [] };
}

const warmup = set({ warmup: true, repMin: null, repMax: null, rir: null });

const template = {
  id: 't', programId: null, name: 'Full Body 2', focus: '', note: '', week: 1, position: 0, revision: 1,
  block: '', phase: '', phaseWeek: 1, isRestDay: false,
  // Stored out of order: the plan reads exercises by position. Two bench rows mirror the reported
  // day, where one movement's last top set was shown on both rows instead of each row's own plan.
  exercises: [
    exercise('bench-backoff', 'Bench Press', 2, [warmup, set({ repMin: 4, repMax: 4 }), set({ repMin: 4, repMax: 4 })]),
    exercise('deadlift', 'Pause Deadlift', 0, [warmup, warmup, ...Array.from({ length: 4 }, () => set({ repMin: 2, repMax: 2, loadText: '75%' }))]),
    exercise('curl', 'Curl', 3),
    exercise('bench-top', 'Bench Press', 1, [warmup, set({ repMin: 3, repMax: 3 })])
  ]
} as unknown as Template;

describe('nextWorkoutPlan', () => {
  it('shows each row the working sets planned for today, at the loads Start would pre-fill', () => {
    const loads = new Map<string, (string | null)[]>([
      ['deadlift', [null, null, '120 kg', '120 kg', '120 kg', '120 kg']],
      ['bench-top', [null, '72.5 kg']],
      ['bench-backoff', [null, '67.5 kg', '67.5 kg']]
    ]);
    const plan = nextWorkoutPlan(template, loads, 90);

    expect(plan.rows).toEqual([
      { key: 'deadlift', name: 'Pause Deadlift', target: '120 kg × 2 · 4 sets' },
      { key: 'bench-top', name: 'Bench Press', target: '72.5 kg × 3 · 1 set' },
      { key: 'bench-backoff', name: 'Bench Press', target: '67.5 kg × 4 · 2 sets' }
    ]);
    expect(plan.more).toBe(1);
  });

  it('labels numeric duration targets in seconds', () => {
    const timed = { ...template, exercises: [exercise('hold', 'Plank', 0, [set({ repMin: 60, repMax: 60 })])] };
    expect(nextWorkoutPlan(timed, undefined, 90, [{ id: 'hold', trackingMode: 'duration' }]).rows[0].target)
      .toBe('60 s · 1 set');
  });

  it('falls back to the printed load hint, and never invents a load, when Start has none', () => {
    const plan = nextWorkoutPlan(template, undefined, 90);
    expect(plan.rows.map(row => row.target)).toEqual(['75% × 2 · 4 sets', '3 · 1 set', '4 · 2 sets']);
  });

  it('estimates the length at the planned rests', () => {
    expect(nextWorkoutPlan(template, undefined, 90).minutes).toBeGreaterThan(0);
  });
});

describe('plannedWorkingTarget', () => {
  const line = (sets: SetPrescription[]) => ({ lineId: 'x', sourceName: 'X', exerciseId: 'x', sets } as unknown as DraftExercise);

  it('names a single lighter or different line that follows, instead of hiding it behind a count', () => {
    const top = set({ repMin: 3, repMax: 3 });
    const backoff = set({ repMin: 6, repMax: 6 });
    expect(plannedWorkingTarget(line([top, backoff, backoff]), ['100 kg', '85 kg', '85 kg']))
      .toBe('100 kg × 3 · 1 set, then 2 at 85 kg × 6');
    // The reported bench day: three like sets whose last one Start pre-fills lighter.
    const ten = set({ repMin: 10, repMax: 10, rir: '3' });
    expect(plannedWorkingTarget(line([warmup, ten, ten, ten]), [null, '57.5 kg', '57.5 kg', '55 kg']))
      .toBe('57.5 kg × 10 · 2 sets, then 1 at 55 kg');
  });

  it('counts the following sets when they span several lines or carry no load to name', () => {
    const top = set({ repMin: 3, repMax: 3 });
    expect(plannedWorkingTarget(line([top, set({ repMin: 5, repMax: 5 }), set({ repMin: 8, repMax: 8 })]), ['100 kg', '90 kg', '80 kg']))
      .toBe('100 kg × 3 · 1 set, then 2 more');
    expect(plannedWorkingTarget(line([top, set({ repMin: 6, repMax: 6 })]), undefined))
      .toBe('3 · 1 set, then 1 more');
  });

  it('is absent for a day with only warm-ups, and counts sets alone when nothing is prescribed', () => {
    expect(plannedWorkingTarget(line([warmup]), undefined)).toBeNull();
    expect(plannedWorkingTarget(line([set({ repMin: null, repMax: null })]), undefined)).toBe('1 set');
  });
});
