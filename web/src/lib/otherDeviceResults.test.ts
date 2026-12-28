import { describe, expect, it } from 'vitest';
import type { LoggedSet, Session, SetPrescription } from '../types';
import { emptyProvenance, restoredProvenance, storedProvenance } from './fillProvenance';
import { withLoggedSetEdit } from './liveAdjustment';
import { noteAimedResults, withOtherResultsAimed } from './otherDeviceResults';

const plan: SetPrescription = {
  repMin: 8, repMax: 10, targetRpe: null, restSeconds: 120, tempo: null, loadText: null, notes: null,
  repsText: null, restText: null, rir: '2', warmup: false, repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted'
};
const suggestion = { suggestedLoadKg: 60, suggestedReps: 10, reason: 'Progress.', sourceSessionId: 'last', sourceDate: '2026-10-05T10:00:00Z',
  progressionMode: 'normal', nutritionContextRevision: null, isBodyweightAdjustment: false, suggestedSystemLoadKg: null, resistanceMode: 'external' } as const;
const set = (id: string, position: number): LoggedSet => ({ id, position, weightKg: 60, reps: 10, rpe: 8, rir: '2', done: false, warmup: false, suggestion });
const blank = (id: string, position: number): LoggedSet => ({ id, position, weightKg: null, reps: null, rpe: null, rir: null, done: false, warmup: false });
const workout = (sets = ['a', 'b', 'c', 'd'].map(set)): Session => ({ id: 's', active: true, templateId: 'day', programId: null, exercises: [{
  id: 'e', exerciseId: 'bench', name: 'Bench', loadModel: 'external', sets, prescription: [plan, plan, plan, plan], loadStepKg: 2.5, availableLoadsKg: null
}] } as unknown as Session);
const withSet = (session: Session, si: number, patch: Partial<LoggedSet>): Session => ({ ...session, exercises: session.exercises.map(exercise =>
  ({ ...exercise, sets: exercise.sets.map((item, index) => index === si ? { ...item, ...patch } : item) })) });
const hard = { done: true, reps: 6, rpe: 10, rir: '0' };
/// As the page reads it: whatever the reading fills in stays apart from the saved log.
const shownFrom = (session: Session, log = emptyProvenance()) =>
  withOtherResultsAimed(session, { ...log, filled: new Map(log.filled), copied: new Map(log.copied) }, [], 'kg', true);
const here = (session: Session, si: number, patch: Partial<LoggedSet>, log = emptyProvenance()) => {
  const next = withLoggedSetEdit(session, 0, si, patch, [], 'kg', true, log.filled, log.copied, undefined, log.manual)!;
  noteAimedResults(log, next);
  return next;
};
const inputs = (session: Session) => session.exercises[0].sets.map(({ weightKg, reps, rir }) => ({ weightKg, reps, rir }));

describe('sets logged on another device', () => {
  it('aim the later sets as if they had been logged here', () => {
    const shown = withOtherResultsAimed(withSet(workout(), 0, hard), emptyProvenance(), [], 'kg', true);
    expect(inputs(shown)).toEqual(inputs(here(workout(), 0, hard)));
    expect(inputs(shown)[1]).not.toEqual(inputs(workout())[1]);
  });

  it('fill the blank sets of a movement with no history', () => {
    const sets = ['a', 'b', 'c', 'd'].map(blank);
    const shown = withOtherResultsAimed(withSet(workout(sets), 0, { done: true, weightKg: 40, reps: 9, rpe: 8, rir: '2' }), emptyProvenance(), [], 'kg', true);
    expect(shown.exercises[0].sets[1].weightKg).toBe(40);
  });

  it('re-aim sets this phone had aimed itself, and take a lesson back when the set is undone', () => {
    const log = emptyProvenance();
    const first = here(workout(), 0, hard, log);
    const twoLogged = withSet(first, 1, { done: true, weightKg: 60, reps: 4, rpe: 10, rir: '0' });
    const second = shownFrom(twoLogged, log);
    expect(inputs(second)[2]).not.toEqual(inputs(first)[2]);
    // Reading the same workout again gives the same answer.
    expect(inputs(shownFrom(twoLogged, log))).toEqual(inputs(second));
    const undone = shownFrom(withSet(first, 0, { done: false, reps: 10, rpe: 8, rir: '2' }), log);
    expect(inputs(undone)[2]).toEqual(inputs(workout())[2]);
  });

  it('leave values the lifter typed, here or on the other device', () => {
    const log = emptyProvenance();
    log.manual.set('b', new Set(['weightKg']));
    const shown = withOtherResultsAimed(withSet(withSet(workout(), 0, hard), 2, { weightKg: 70 }), log, [], 'kg', true);
    expect(inputs(shown)[1]).toEqual(inputs(workout())[1]);
    expect(inputs(shown)[2].weightKg).toBe(70);
  });

  it('change nothing once this page has aimed from the same sets, also after a restart', () => {
    const log = emptyProvenance();
    const logged = here(workout(), 0, hard, log);
    expect(withOtherResultsAimed(logged, log, [], 'kg', true)).toBe(logged);
    const ids = new Set(['a', 'b', 'c', 'd']);
    const restored = restoredProvenance(JSON.parse(JSON.stringify(storedProvenance(log, ids))), ids);
    expect(withOtherResultsAimed(logged, restored, [], 'kg', true)).toBe(logged);
  });

  it('leave a fresh workout and one without a plan alone', () => {
    const fresh = workout();
    expect(withOtherResultsAimed(fresh, emptyProvenance(), [], 'kg', true)).toBe(fresh);
    const manual = { ...withSet(workout(), 0, hard), manual: true };
    expect(withOtherResultsAimed(manual, emptyProvenance(), [], 'kg', true)).toBe(manual);
  });
});
