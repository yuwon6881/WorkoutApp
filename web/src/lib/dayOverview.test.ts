import { describe, expect, it } from 'vitest';
import { dayContext, muscleDepth, muscleShare, rankMuscles, splitTarget } from './dayOverview';

const day = (over: Partial<Parameters<typeof dayContext>[0]>) => ({ week: 2, block: 'Block 1', phase: null, focus: null, ...over });

describe('dayContext', () => {
  it('names the week and only what the block says beyond its number', () => {
    expect(dayContext(day({}))).toBe('Week 2');
    expect(dayContext(day({ block: 'Accumulation', phase: 'Hypertrophy', focus: 'Chest' }))).toBe('Week 2 · Accumulation · Hypertrophy · Chest');
  });
  it('says the same word once', () => {
    expect(dayContext(day({ block: 'Hypertrophy', phase: 'hypertrophy ' }))).toBe('Week 2 · Hypertrophy');
  });
  it('gives a workout of its own no week', () => {
    expect(dayContext(day({ week: 1, block: '' }))).toBe('');
    expect(dayContext(day({ week: 1, block: null, focus: 'Push' }))).toBe('Push');
  });
});

describe('rankMuscles', () => {
  const muscles = (count: number) => Array.from({ length: count }, (_, index) => ({ muscle: `m${index}`, sets: count - index }));
  it('gives each of the first five a row, and a sixth the line the rest would have taken', () => {
    expect(rankMuscles(muscles(4)).rest).toEqual([]);
    expect(rankMuscles(muscles(6)).ranked).toHaveLength(6);
    expect(rankMuscles(muscles(7)).ranked).toHaveLength(5);
    expect(rankMuscles(muscles(7)).rest.map(entry => entry.muscle)).toEqual(['m5', 'm6']);
  });
});

describe('muscleShare', () => {
  it('measures against the busiest muscle and never vanishes', () => {
    expect(muscleShare(9, 9)).toBe(100);
    expect(muscleShare(0.5, 20)).toBe(4);
    expect(muscleShare(0, 0)).toBe(0);
  });
});

describe('muscleDepth', () => {
  it('runs from the lightest shade a trained muscle takes to full accent for the busiest', () => {
    expect([muscleDepth(0, 9), muscleDepth(4.5, 9), muscleDepth(9, 9)]).toEqual([40, 70, 100]);
    expect(muscleDepth(0, 0)).toBe(40);
  });
});

describe('splitTarget', () => {
  it('parts what to do from how hard', () => {
    expect(splitTarget('8–10 · 2 RIR')).toEqual({ reps: '8–10', effort: '2 RIR' });
    expect(splitTarget('30–60 s')).toEqual({ reps: '30–60 s', effort: null });
    expect(splitTarget('—')).toEqual({ reps: '—', effort: null });
  });
});
