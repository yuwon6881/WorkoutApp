import { describe, expect, it } from 'vitest';
import type { Exercise, LoggedSet, Session, SessionExercise, SetPrescription } from '../types';
import { exerciseLoadGrid, movedLoadGrids, withCarriedLoadGrids, withLoadGrid, withUpdatedLoadGrids } from './exerciseLoadGrid';
import { withLiveAdjustment, withLoggedSetEdit } from './liveAdjustment';

const plan: SetPrescription = {
  repMin: 8, repMax: 10, targetRpe: null, restSeconds: 120, tempo: null, loadText: null, notes: null,
  repsText: null, restText: null, rir: '2', warmup: false, repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted'
};
const suggestion = { suggestedLoadKg: 44, suggestedReps: 10, reason: 'Progress.', sourceSessionId: 'last', sourceDate: '2026-10-05T10:00:00Z',
  progressionMode: 'normal', nutritionContextRevision: null, isBodyweightAdjustment: false, suggestedSystemLoadKg: null, resistanceMode: 'external' } as const;
const set = (id: string, position: number): LoggedSet => ({ id, position, weightKg: 44, reps: 10, rpe: 8, rir: '2', done: false, warmup: false, suggestion });
const curl = (patch: Partial<SessionExercise> = {}): SessionExercise => ({
  id: 'e', exerciseId: 'curl', name: 'Curl', loadModel: 'external', sets: [set('a', 0), set('b', 1), set('c', 2)],
  prescription: [plan, plan, plan], ...patch
} as SessionExercise);
const library = (patch: Partial<Exercise>): Exercise[] => [{ id: 'curl', name: 'Curl', ...patch } as Exercise];
const session = (exercise: SessionExercise): Session => ({ id: 's', exercises: [exercise] } as unknown as Session);

describe('one load grid for every logger control', () => {
  it('reads the gym grid the server resolved for the workout before the catalog and the default', () => {
    expect(exerciseLoadGrid(curl({ loadStepKg: 1, availableLoadsKg: [40, 44] }), library({ loadStepKg: 2.5 }), 'kg'))
      .toEqual({ stepKg: 1, availableLoadsKg: [40, 44] });
    expect(exerciseLoadGrid(curl(), library({ loadStepKg: 2, availableLoadsKg: null }), 'kg')).toEqual({ stepKg: 2, availableLoadsKg: null });
    expect(exerciseLoadGrid(curl(), [], 'kg')).toEqual({ stepKg: 2.5, availableLoadsKg: null });
  });

  it('re-aims an offline-recovered workout, with no catalog, against the gym weights only', () => {
    const recovered = session(curl({ loadStepKg: 2, availableLoadsKg: [36, 40, 44, 48] }));
    const next = withLoggedSetEdit(recovered, 0, 0, { done: true, reps: 6, rpe: 10, rir: '0' }, [], 'kg', true, new Map());
    const aimed = next!.exercises[0].sets[1].weightKg;
    expect(aimed).not.toBe(44);
    expect([36, 40, 44, 48]).toContain(aimed);
  });

  it('puts settings saved mid-workout on every matching exercise, so they survive a restart with the draft', () => {
    const draft = session(curl({ loadStepKg: 2.5, availableLoadsKg: null }));
    const next = withLoadGrid(draft, 'curl', { stepKg: 1, availableLoadsKg: [10, 12] });
    expect(next.exercises[0]).toMatchObject({ loadStepKg: 1, availableLoadsKg: [10, 12] });
    expect(withLoadGrid(draft, 'other', { stepKg: 1, availableLoadsKg: null })).toBe(draft);
  });
});

describe('changing the increment mid-workout', () => {
  const at = (load: number) => ({ ...suggestion, suggestedLoadKg: load });
  const draftAt = (load: number, typed = false) => session(curl({
    sets: [0, 1, 2].map(i => ({ ...set(`s${i}`, i), weightKg: typed && i === 2 ? 43 : load, suggestion: at(load) }))
  }));

  it('moves every untouched pending set onto the new step, and leaves a typed set alone', () => {
    const next = withLiveAdjustment(draftAt(42.5, true), 0, null, { stepKg: 5, availableLoadsKg: null }, true, new Map());
    const loads = next.exercises[0].sets.map(s => s.weightKg);
    expect(loads[0]! % 5).toBe(0);
    expect(loads[1]! % 5).toBe(0);
    expect(loads[2]).toBe(43);
  });

  it('keeps a set that already sits on the new step', () => {
    const draft = draftAt(40);
    expect(withLiveAdjustment(draft, 0, null, { stepKg: 5, availableLoadsKg: null }, true, new Map())).toBe(draft);
  });
});

describe('weights changed outside the workout', () => {
  const at = (loadStepKg: number | null, patch: Partial<SessionExercise> = {}) => session(curl({ loadStepKg, availableLoadsKg: null, ...patch }));

  it('names an exercise whose step or weight list moved, and nothing else', () => {
    expect([...movedLoadGrids(at(2.5), at(5))]).toEqual(['curl']);
    expect([...movedLoadGrids(at(2.5), at(2.5, { availableLoadsKg: [10, 20] }))]).toEqual(['curl']);
    expect(movedLoadGrids(at(2.5), at(2.5)).size).toBe(0);
    // A first grid, a swap and a row that is new here say nothing about weights having changed.
    expect(movedLoadGrids(at(null), at(5)).size).toBe(0);
    expect(movedLoadGrids(at(2.5), at(5, { exerciseId: 'other' })).size).toBe(0);
    expect(movedLoadGrids(at(2.5), at(5, { id: 'added' })).size).toBe(0);
  });
});

describe('a saved copy from a set patch', () => {
  it('keeps the grid this device had, and takes a fresh one when the server sends it', () => {
    const before = session(curl({ loadStepKg: 1, availableLoadsKg: [10, 12] }));
    const patched = session(curl());
    expect(withCarriedLoadGrids(patched, before).exercises[0]).toMatchObject({ loadStepKg: 1, availableLoadsKg: [10, 12] });
    const fresh = session(curl({ loadStepKg: 2, availableLoadsKg: null }));
    expect(withCarriedLoadGrids(fresh, before)).toBe(fresh);
  });

  it('adopts refreshed server load grids onto a draft without altering reference when unchanged', () => {
    const draft = session(curl({ loadStepKg: 2.5, availableLoadsKg: null }));
    const same = session(curl({ loadStepKg: 2.5, availableLoadsKg: null }));
    expect(withUpdatedLoadGrids(draft, same)).toBe(draft);
    const updated = session(curl({ loadStepKg: 0, availableLoadsKg: [10, 15, 20] }));
    expect(withUpdatedLoadGrids(draft, updated).exercises[0]).toMatchObject({ loadStepKg: 0, availableLoadsKg: [10, 15, 20] });
  });
});
