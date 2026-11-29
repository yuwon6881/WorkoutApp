import { describe, expect, it } from 'vitest';
import type { LoggedSet, Session, SessionExercise, SetProgressionSuggestion } from '../types';
import { reaimLoadBand, sessionHasLoadBand, withLoadBandTargets } from './loadBand';

const banded: SetProgressionSuggestion = {
  suggestedLoadKg: 102.5, suggestedReps: 3, reason: 'Middle of the band: 85-90% of your estimated 1RM. Adjust to the target effort.',
  sourceSessionId: 's0', sourceDate: '2026-11-20', progressionMode: 'normal', nutritionContextRevision: null,
  isBodyweightAdjustment: false, suggestedSystemLoadKg: null, resistanceMode: 'external',
  percentBand: { lowerKg: 100, middleKg: 102.5, upperKg: 105 }
};
const set = (id: string, patch: Partial<LoggedSet> = {}): LoggedSet => ({
  id, position: 0, weightKg: 102.5, reps: 3, rpe: null, done: false, warmup: false, suggestion: banded, ...patch
});
const session = (sets: LoggedSet[]): Session => ({
  id: 'w', templateId: null, programId: null, name: 'Day 1', note: '', active: true, startedAt: '', finishedAt: null,
  revision: 1, volumeKg: null, completedSets: 0, warmupSets: 0,
  exercises: [{ id: 'e', exerciseId: 'squat', name: 'Back Squat', position: 0, note: '', prescription: [], sets,
    sequenceGroup: '', substitutions: [], progression: null } as SessionExercise]
});
const sets = (value: Session) => value.exercises[0].sets;

describe('percentage load band', () => {
  it('is offered only when a set was prescribed from a band', () => {
    expect(sessionHasLoadBand(session([set('a')]).exercises)).toBe(true);
    expect(sessionHasLoadBand(session([set('a', { suggestion: { ...banded, percentBand: null } })]).exercises)).toBe(false);
  });

  it('shows each target at the chosen end and says which end it is', () => {
    const shown = sets(withLoadBandTargets(session([set('a')]), 'upper'))[0].suggestion!;
    expect(shown.suggestedLoadKg).toBe(105);
    expect(shown.reason).toBe('Upper end of the band: 85-90% of your estimated 1RM. Adjust to the target effort.');
    // Every end comes from the band, so a target already shown at one end moves cleanly to another.
    const back = sets(withLoadBandTargets(withLoadBandTargets(session([set('a')]), 'lower'), 'middle'))[0].suggestion!;
    expect(back).toEqual(banded);
    const untouched = session([set('a')]);
    expect(withLoadBandTargets(untouched, 'middle')).toBe(untouched);
  });

  it('moves unlogged sets holding a band weight and keeps logged, warm-up and typed values', () => {
    const before = session([
      set('fill'),
      set('logged', { done: true }),
      set('typed', { weightKg: 97.5 }),
      set('warm', { warmup: true }),
      set('blank', { weightKg: null })
    ]);
    const lower = reaimLoadBand(before, 'lower');
    expect(sets(lower).map(item => item.weightKg)).toEqual([100, 102.5, 97.5, 102.5, null]);
    // A set left at one end follows to the other.
    expect(sets(reaimLoadBand(lower, 'upper'))[0].weightKg).toBe(105);
    expect(reaimLoadBand(before, 'middle')).toBe(before);
  });
});
