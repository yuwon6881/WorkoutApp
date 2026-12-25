import { describe, expect, it } from 'vitest';
import { exerciseNameRuns, hiddenExercises } from './exerciseNameRuns';

const names = ['Bench Press', 'Bench Press', 'Lat Pullover', 'Pec Deck', 'bench press ', 'Lat Pullover'];

describe('exerciseNameRuns', () => {
  it('names a repeated exercise once, where it first appears', () => {
    expect(exerciseNameRuns(names)).toEqual([
      { name: 'Bench Press', count: 3 }, { name: 'Lat Pullover', count: 2 }, { name: 'Pec Deck', count: 1 }
    ]);
    expect(exerciseNameRuns([])).toEqual([]);
  });

  it('counts every exercise left out, so shown and hidden add up to the day', () => {
    const runs = exerciseNameRuns(names);
    for (let shown = 0; shown <= runs.length; shown++) {
      const told = runs.slice(0, shown).reduce((total, run) => total + run.count, 0);
      expect(told + hiddenExercises(runs, shown)).toBe(names.length);
    }
  });
});
