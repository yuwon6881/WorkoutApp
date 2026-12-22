import { describe, expect, it } from 'vitest';
import type { DraftExercise, Exercise } from '../types';
import { draftExerciseName, selectDraftExercise, writtenMovementKey } from './draftExerciseSwap';
import { blankExercise, blankSet } from './importDraftWeeks';

const library = [
  { id: 'glute', name: 'Glute Ham Raise', aliases: [] },
  { id: 'reverse', name: 'Reverse Hyper', aliases: ['reverse hyperextension'] },
  { id: 'nordic', name: 'Nordic Ham Curl', aliases: [] }
] as Exercise[];
const draft = { exerciseId: 'glute', sourceName: 'GLUTE HAM RAISE', substitutions: ['reverse hyper', 'reverse hyperextension', 'nordic ham curl'], demoLinks: [], sets: [] } as unknown as DraftExercise;

describe('draft exercise selection', () => {
  it('updates the name and exchanges deduplicated alternatives on a swap', () => {
    const next = selectDraftExercise(draft, library[1], library, true);
    expect(next.sourceName).toBe('Reverse Hyper');
    expect(next.exerciseId).toBe('reverse');
    expect(next.substitutions).toEqual(['Glute Ham Raise', 'nordic ham curl']);
  });
  it('preserves the printed name when initially mapping an import', () => {
    expect(selectDraftExercise({ ...draft, exerciseId: null }, library[0], library, true).sourceName).toBe('GLUTE HAM RAISE');
    expect(draftExerciseName(draft, library)).toBe('Glute Ham Raise');
    expect(draftExerciseName({ ...draft, exerciseId: null }, library)).toBe('GLUTE HAM RAISE');
  });

  it('names a user-added placeholder row after the library exercise it is linked to', () => {
    const added = { ...draft, sourceName: 'New exercise', exerciseId: null };
    expect(selectDraftExercise(added, library[0], library, true).sourceName).toBe('Glute Ham Raise');
  });

  it('keys a placeholder row by its own line so two added rows never share a movement', () => {
    const a = { ...draft, lineId: 'a', sourceName: 'New exercise', movementKey: null };
    const b = { ...draft, lineId: 'b', sourceName: ' new  Exercise ', movementKey: null };
    expect(writtenMovementKey(a)).not.toBe(writtenMovementKey(b));
    expect(writtenMovementKey({ ...draft, lineId: 'a', movementKey: null })).toBe(writtenMovementKey({ ...draft, lineId: 'b', movementKey: null }));
  });
});

describe('a swap between reps and time', () => {
  const [bench, plank, row] = [
    { id: 'bench', name: 'Bench press', aliases: [], trackingMode: 'reps' }, { id: 'plank', name: 'Plank', aliases: [], trackingMode: 'duration' },
    { id: 'row', name: 'Row', aliases: [], trackingMode: 'reps' }
  ] as unknown as Exercise[];
  const planned = { ...blankExercise(), exerciseId: 'bench', sourceName: 'Bench press', sets: [
    { ...blankSet(), warmup: true, targetRpe: null, restSeconds: 45 },
    { ...blankSet(), repMin: 5, repMax: 5, targetRpe: null, rir: '2', repsText: '5', notes: 'Pause set' }
  ] };

  it('starts from seconds, without reading the reps as time or keeping an effort', () => {
    const held = selectDraftExercise(planned, plank, [bench, plank, row], false);
    expect(held.sets.map(set => [set.repMin, set.repMax, set.targetRpe, set.rir, set.repsText])).toEqual([[30, 60, null, null, null], [30, 60, null, null, null]]);
    expect(held.sets.map(set => [set.warmup, set.restSeconds, set.notes])).toEqual([[true, 45, null], [false, null, 'Pause set']]);
  });

  it('comes back to reps with an effort for each working set', () => {
    const held = selectDraftExercise(planned, plank, [bench, plank, row], false);
    const back = selectDraftExercise(held, row, [bench, plank, row], false);
    expect(back.sets.map(set => [set.repMin, set.repMax, set.targetRpe])).toEqual([[8, 12, null], [8, 12, 8]]);
  });

  it('leaves the targets alone between two exercises counted the same way, and for one just linked', () => {
    expect(selectDraftExercise(planned, row, [bench, plank, row], false).sets[1]).toMatchObject({ repMin: 5, repMax: 5, rir: '2' });
    const printed = { ...planned, exerciseId: null, sourceName: 'Plank hold', sets: [{ ...blankSet(), repMin: 20, repMax: 20, targetRpe: null }] };
    expect(selectDraftExercise(printed, plank, [bench, plank, row], true).sets[0]).toMatchObject({ repMin: 20, repMax: 20 });
  });

  it('gives an added exercise that is held a time to hold', () => {
    expect(selectDraftExercise(blankExercise(), plank, [plank], false).sets[0]).toMatchObject({ repMin: 30, repMax: 60, targetRpe: null });
    expect(selectDraftExercise(blankExercise(), bench, [bench], false).sets[0]).toMatchObject({ repMin: 8, repMax: 12, targetRpe: 8 });
  });
});
