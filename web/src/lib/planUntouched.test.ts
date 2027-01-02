import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import { planUntouched } from './workoutRecoveryComparison';

const set = { id: 'set', position: 0, weightKg: 60, reps: 8, rpe: 8, done: false, warmup: false };
const session = (change: object = {}, exercise: object = {}) => ({
  id: 'session', programId: 'program', name: 'Push', note: '', revision: 3, planChanged: false,
  exercises: [{ id: 'row', exerciseId: 'bench', name: 'Bench', position: 0, note: '', sequenceGroup: '', restSeconds: 90, prescription: [{ repMin: 8, repMax: 10 }], sets: [set], ...exercise }],
  ...change
}) as unknown as Session;

describe('a plan the finish review has nothing to ask about', () => {
  it('is one the server called unchanged, whatever was logged since', () => {
    expect(planUntouched(session({}, { sets: [{ ...set, weightKg: 62.5, reps: 9, done: true }] }), session())).toBe(true);
  });

  it('is never assumed: an older server, a changed plan, or no answer yet all ask', () => {
    expect(planUntouched(session(), undefined)).toBe(false);
    expect(planUntouched(session(), session({ planChanged: undefined }))).toBe(false);
    expect(planUntouched(session(), session({ planChanged: true }))).toBe(false);
  });

  it('is not one changed here since that answer', () => {
    expect(planUntouched(session({}, { restSeconds: 120 }), session())).toBe(false);
    expect(planUntouched(session({}, { sets: [set, { ...set, id: 'added', position: 1 }] }), session())).toBe(false);
    expect(planUntouched(session({}, { sets: [{ ...set, warmup: true }] }), session())).toBe(false);
  });
});
