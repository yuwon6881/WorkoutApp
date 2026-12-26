import { describe, expect, it } from 'vitest';
import type { LoggedSet, Session, SetPrescription, SetProgressionSuggestion } from '../types';
import { emptyProvenance } from './fillProvenance';
import { withLoggedSetEdit } from './liveAdjustment';
import { withSetRemovedAndReaim, withSetRestoredAndReaim, withSetTypeAndReaim } from './setListEdits';

const grid = { stepKg: 2.5, availableLoadsKg: null };
const plan = (overrides: Partial<SetPrescription> = {}): SetPrescription => ({
  repMin: 8, repMax: 12, targetRpe: null, restSeconds: 120, tempo: null, loadText: null, notes: null,
  repsText: null, restText: null, rir: '2', warmup: false,
  repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted', ...overrides
});
const suggestion = (load: number, reps: number): SetProgressionSuggestion => ({
  suggestedLoadKg: load, suggestedReps: reps, reason: 'Progress.', sourceSessionId: 'last', sourceDate: '2026-10-05T10:00:00Z',
  progressionMode: 'normal', nutritionContextRevision: null, isBodyweightAdjustment: false, suggestedSystemLoadKg: null, resistanceMode: 'external'
});
const makeSet = (id: string, position: number, load = 60, reps = 10, overrides: Partial<LoggedSet> = {}): LoggedSet => ({
  id, position, weightKg: load, reps, rpe: 8, rir: '2', done: false, warmup: false, suggestion: suggestion(load, reps), ...overrides
});
const makeDraft = (sets: LoggedSet[], plans: SetPrescription[] = sets.map(() => plan())): Session => ({
  id: 's', templateId: 't', programId: null, name: 'Push', note: '', active: true,
  startedAt: '2026-12-25T08:00:00Z', finishedAt: null, revision: 1, volumeKg: null,
  completedSets: 0, warmupSets: 0,
  exercises: [{
    id: 'e', exerciseId: 'bench', name: 'Bench press', position: 0, note: '', sequenceGroup: '',
    substitutions: [], progression: null, loadModel: 'external', sets, prescription: plans
  }]
});

describe('setListEdits re-aiming', () => {
  it('returns later sets to 60 kg when a heavier logged set that moved them to 70 kg is deleted, and moves them back on Undo', () => {
    const provenance = emptyProvenance();
    const start = makeDraft([makeSet('s1', 0), makeSet('s2', 1), makeSet('s3', 2)]);
    const afterLog = withLoggedSetEdit(start, 0, 0, { done: true, weightKg: 70, reps: 12, rpe: 8, rir: '2' }, [], 'kg', true,
      provenance.filled, provenance.copied, grid, provenance.manual)!;
    expect(afterLog.exercises[0].sets.slice(1).map(s => s.weightKg)).toEqual([70, 70]);

    const removed = withSetRemovedAndReaim(afterLog, 0, 0, [], 'kg', true, provenance, grid)!;
    expect(removed.next.exercises[0].sets.map(s => s.position)).toEqual([0, 1]);
    expect(removed.next.exercises[0].sets.map(s => s.weightKg)).toEqual([60, 60]);

    const undone = withSetRestoredAndReaim(removed.next, removed.removed, [], 'kg', true, provenance, grid)!;
    expect(undone.exercises[0].sets.map(s => s.id)).toEqual(['s1', 's2', 's3']);
    expect(undone.exercises[0].sets.slice(1).map(s => s.weightKg)).toEqual([70, 70]);
  });

  it('never overwrites typed values on later sets when deleting, undoing, or changing type', () => {
    const provenance = emptyProvenance();
    const start = makeDraft([makeSet('s1', 0), makeSet('s2', 1), makeSet('s3', 2)]);
    const withTyped = withLoggedSetEdit(start, 0, 2, { weightKg: 55 }, [], 'kg', true,
      provenance.filled, provenance.copied, grid, provenance.manual)!;
    const afterLog = withLoggedSetEdit(withTyped, 0, 0, { done: true, weightKg: 70, reps: 12, rpe: 8, rir: '2' }, [], 'kg', true,
      provenance.filled, provenance.copied, grid, provenance.manual)!;
    expect(afterLog.exercises[0].sets[1].weightKg).toBe(70);
    expect(afterLog.exercises[0].sets[2].weightKg).toBe(55);

    const removed = withSetRemovedAndReaim(afterLog, 0, 0, [], 'kg', true, provenance, grid)!;
    expect(removed.next.exercises[0].sets.map(s => s.weightKg)).toEqual([60, 55]);

    const undone = withSetRestoredAndReaim(removed.next, removed.removed, [], 'kg', true, provenance, grid)!;
    expect(undone.exercises[0].sets.map(s => s.weightKg)).toEqual([70, 70, 55]);

    const changed = withSetTypeAndReaim(undone, 0, 0, 'dropset', [], 'kg', true, provenance, grid);
    expect(changed.exercises[0].sets.map(s => s.weightKg)).toEqual([70, 60, 55]);
  });

  it('re-aims a drop set back to its own base load when changed to a pause set, and remembers AMRAP targets', () => {
    const provenance = emptyProvenance();
    const start = makeDraft(
      [makeSet('s1', 0), makeSet('s2', 1)],
      [plan(), plan({ notes: 'Dropset' })]
    );
    const afterLog = withLoggedSetEdit(start, 0, 0, { done: true, weightKg: 70, reps: 10, rpe: 8, rir: '2' }, [], 'kg', true,
      provenance.filled, provenance.copied, grid, provenance.manual)!;
    expect(afterLog.exercises[0].sets[1].weightKg).toBe(70);

    const paused = withSetTypeAndReaim(afterLog, 0, 1, 'pause', [], 'kg', true, provenance, grid);
    expect(paused.exercises[0].sets[1].weightKg).toBe(60);

    const original = plan({ targetRpe: null, rir: '2', rpeSource: 'extracted', repsText: '8-12' });
    const roundTrip = withSetTypeAndReaim(
      withSetTypeAndReaim(makeDraft([makeSet('a', 0)], [original]), 0, 0, 'amrap', [], 'kg', true, provenance, grid),
      0, 0, 'normal', [], 'kg', true, provenance, grid
    );
    expect(roundTrip.exercises[0].prescription[0]).toEqual(original);
  });
});

describe('type changes keep untouched sets following live adjustment (Fix A & Fix B)', () => {
  const threeSets = (lastPlan: Partial<SetPrescription> = {}, lastSet: Partial<LoggedSet> = {}) => makeDraft(
    [makeSet('s1', 0), makeSet('s2', 1), makeSet('s3', 2, 60, 10, lastSet)],
    [plan(), plan(), plan(lastPlan)]
  );
  const logHeavy = (draft: Session, provenance: ReturnType<typeof emptyProvenance>) =>
    withLoggedSetEdit(draft, 0, 0, { done: true, weightKg: 75, reps: 11, rpe: 8, rir: '2' }, [], 'kg', true,
      provenance.filled, provenance.copied, grid, provenance.manual)!;
  const changeLast = (draft: Session, type: 'normal' | 'amrap', provenance: ReturnType<typeof emptyProvenance>) =>
    withSetTypeAndReaim(draft, 0, 2, type, [], 'kg', true, provenance, grid);

  it('normal -> AMRAP stays untouched and reaches 72.5 x 12 @ 0 RIR in both orders', () => {
    const p1 = emptyProvenance();
    const changedFirst = changeLast(threeSets(), 'amrap', p1);
    expect(changedFirst.exercises[0].sets[2]).toMatchObject({ weightKg: 60, reps: 10, rpe: 10, rir: '0' });
    const result1 = logHeavy(changedFirst, p1).exercises[0].sets[2];

    const p2 = emptyProvenance();
    const result2 = changeLast(logHeavy(threeSets(), p2), 'amrap', p2).exercises[0].sets[2];

    expect(result1).toMatchObject({ weightKg: 72.5, reps: 12, rpe: 10, rir: '0' });
    expect(result2).toMatchObject({ weightKg: 72.5, reps: 12, rpe: 10, rir: '0' });
    expect(result1).toEqual(result2);
  });

  it('AMRAP 8-12 @ 0 RIR -> normal reaches 72.5 x 12 @ 2 RIR in both orders', () => {
    const amrapPlan = { notes: 'To failure / AMRAP', targetRpe: 10, rir: '0' };
    const amrapSet = { rpe: 10, rir: '0' };

    const p1 = emptyProvenance();
    const result1 = logHeavy(changeLast(threeSets(amrapPlan, amrapSet), 'normal', p1), p1).exercises[0].sets[2];

    const p2 = emptyProvenance();
    const result2 = changeLast(logHeavy(threeSets(amrapPlan, amrapSet), p2), 'normal', p2).exercises[0].sets[2];

    expect(result1).toMatchObject({ weightKg: 72.5, reps: 12, rpe: 8, rir: '2' });
    expect(result2).toMatchObject({ weightKg: 72.5, reps: 12, rpe: 8, rir: '2' });
    expect(result1).toEqual(result2);
  });

  it('leaves a typed effort alone when changing normal -> AMRAP', () => {
    const provenance = emptyProvenance();
    const typed = withLoggedSetEdit(threeSets(), 0, 2, { rpe: 7, rir: '3' }, [], 'kg', true,
      provenance.filled, provenance.copied, grid, provenance.manual)!;
    const changed = changeLast(typed, 'amrap', provenance);
    expect(changed.exercises[0].sets[2]).toMatchObject({ weightKg: 60, reps: 10, rpe: 7, rir: '3' });
  });

  it.each([
    ['placeholder 1-1 bounds', { repMin: 1, repMax: 1 }],
    ['null bounds', { repMin: null, repMax: null }]
  ])('clears open AMRAP %s on leaving AMRAP and moves to 72.5 x blank @ 2 RIR in both orders', (_label, bounds) => {
    const openPlan = { ...bounds, repsText: 'AMRAP', notes: 'To failure / AMRAP', targetRpe: 10, rir: '0' };
    const openSet = { weightKg: 60, reps: null, rpe: 10, rir: '0' };

    const p1 = emptyProvenance();
    const changedFirst = changeLast(threeSets(openPlan, openSet), 'normal', p1);
    expect(changedFirst.exercises[0].prescription[2]).toMatchObject({ repMin: null, repMax: null, repsText: null });
    const result1 = logHeavy(changedFirst, p1).exercises[0].sets[2];

    const p2 = emptyProvenance();
    const loggedFirst = changeLast(logHeavy(threeSets(openPlan, openSet), p2), 'normal', p2);
    expect(loggedFirst.exercises[0].prescription[2]).toMatchObject({ repMin: null, repMax: null, repsText: null });
    const result2 = loggedFirst.exercises[0].sets[2];

    expect(result1).toMatchObject({ weightKg: 72.5, reps: null, rpe: 8, rir: '2' });
    expect(result2).toMatchObject({ weightKg: 72.5, reps: null, rpe: 8, rir: '2' });
    expect(result1).toEqual(result2);
  });

  it('round-trips a program AMRAP set through warmup with its starting effort restored', () => {
    const openPlan = {
      repMin: 1, repMax: 1, repsText: 'AMRAP', notes: 'Last set to failure',
      targetRpe: 10, rir: '0', repsSource: 'extracted' as const, rpeSource: 'extracted' as const, restSource: 'extracted' as const
    };
    const openSet = { weightKg: 60, reps: null, rpe: 10, rir: '0' };
    const base = threeSets(openPlan, openSet);
    const expectedPlan = { ...base.exercises[0].prescription[2] };
    const expectedIds = base.exercises[0].sets.map(s => s.id);
    const amrapId = expectedIds[2];

    const provenance = emptyProvenance();
    const asWarmup = withSetTypeAndReaim(base, 0, 2, 'warmup', [], 'kg', true, provenance, grid);
    const warmIndex = asWarmup.exercises[0].sets.findIndex(s => s.id === amrapId);
    expect(warmIndex).toBe(0);
    expect(asWarmup.exercises[0].sets[0]).toMatchObject({ warmup: true, rpe: null, rir: null });

    const back = withSetTypeAndReaim(asWarmup, 0, warmIndex, 'amrap', [], 'kg', true, provenance, grid);
    const ex = back.exercises[0];
    expect(ex.sets.map(s => s.id)).toEqual(expectedIds);
    expect(ex.prescription[2]).toEqual(expectedPlan);
    expect(ex.sets[2]).toMatchObject({ warmup: false, rpe: 10, rir: '0' });
  });
});
