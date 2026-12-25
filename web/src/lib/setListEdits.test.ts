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
