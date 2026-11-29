import { describe, expect, it } from 'vitest';
import type { DraftExercise, Exercise, ImportDraft } from '../types';
import { selectDraftExercise } from './draftExerciseSwap';
import { applyExerciseEdit } from './exerciseEditScope';
import { asksWhichMovement } from './importUncertaintySettle';

const dropped = { flag: true, reason: 'Linked by setting aside "sumo" from the written name; check this is the same movement.' };
const aboutRest = { flag: true, reason: 'The page prints 2-4 min of rest; check the rest.' };
const library = [
  { id: 'sumo', name: 'Sumo Deadlift', aliases: [] },
  { id: 'squat', name: 'High-Bar Back Squat', aliases: [] }
] as unknown as Exercise[];
const row = (lineId: string, patch: Partial<DraftExercise> = {}): DraftExercise => ({
  lineId, sourceName: 'SUMO HIGH BAR SQUAT', exerciseId: 'squat', notes: null, sets: [], sequenceGroup: '',
  substitutions: [], movementKey: 'sumo high bar squat', uncertainty: dropped, ...patch
});

describe('settling an uncertain movement', () => {
  it('reads a dropped-words link or a movement option as a movement question, not a rest one', () => {
    expect(asksWhichMovement(dropped)).toBe(true);
    expect(asksWhichMovement({ flag: true, reason: 'Rest is unclear', options: [{ label: 'Sumo', exerciseId: 'sumo' }] })).toBe(true);
    expect(asksWhichMovement(aboutRest)).toBe(false);
    expect(asksWhichMovement({ ...dropped, flag: false })).toBe(false);
  });

  it('answers the flag when the review swaps the row to another movement', () => {
    const swapped = selectDraftExercise(row('a'), library[0], library, true);
    expect(swapped.uncertainty).toEqual({ flag: false, reason: dropped.reason });
  });

  it('keeps asking when the swap does not answer the question', () => {
    expect(selectDraftExercise(row('a', { uncertainty: aboutRest }), library[0], library, true).uncertainty).toEqual(aboutRest);
    // Linking an unlinked row, or picking the movement already linked, is not a different answer.
    expect(selectDraftExercise(row('a', { exerciseId: null }), library[0], library, true).uncertainty).toEqual(dropped);
    expect(selectDraftExercise(row('a'), library[1], library, true).uncertainty).toEqual(dropped);
  });

  it('settles every occurrence the swap reaches and none it does not', () => {
    const draft: ImportDraft = { programName: 'P', workouts: [
      { lineId: 'w1', week: 1, name: 'Day', focus: null, notes: null, block: 'A', blockId: 'A', phase: null, phaseWeek: 1, isRestDay: false, exercises: [row('a')] },
      { lineId: 'w2', week: 2, name: 'Day', focus: null, notes: null, block: 'A', blockId: 'A', phase: null, phaseWeek: 1, isRestDay: false, exercises: [row('b')] },
      { lineId: 'w3', week: 3, name: 'Day', focus: null, notes: null, block: 'B', blockId: 'B', phase: null, phaseWeek: 1, isRestDay: false, exercises: [row('c')] }
    ] };
    const base = draft.workouts[0].exercises[0];
    const next = applyExerciseEdit(draft, base, selectDraftExercise(base, library[0], library, true), 'block', library);
    const flags = next.workouts.map(day => day.exercises[0].uncertainty?.flag);
    expect(flags).toEqual([false, false, true]);
  });
});
