import { describe, expect, it } from 'vitest';
import type { DraftExercise, DraftSet } from '../types';
import { estimateWorkoutMinutes } from './workoutEstimate';

const set = (restSeconds: number | null = null): DraftSet => ({
  repMin: 8, repMax: 10, targetRpe: null, restSeconds, tempo: null, loadText: null, notes: null,
  repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted', repsText: null, restText: null, rir: null, warmup: false
});
const exercise = (sets: DraftSet[], restSeconds?: number): DraftExercise => ({
  lineId: Math.random().toString(), sourceName: 'Lift', exerciseId: null, notes: null, sets, sequenceGroup: '', substitutions: [], restSeconds
});

describe('estimateWorkoutMinutes', () => {
  it('adds work, rests between sets and one move between exercises, rounded to five minutes', () => {
    // 6 sets × 40 s, 2 × 2 rests of 120 s, one 90 s move: 240 + 480 + 90 = 810 s ≈ 13.5 min → 15.
    expect(estimateWorkoutMinutes([exercise([set(), set(), set()], 120), exercise([set(), set(), set()], 120)], 90)).toBe(15);
  });

  it('skips recovery between successive warm-ups but rests before working sets', () => {
    const warmup = { ...set(600), warmup: true };
    expect(estimateWorkoutMinutes([exercise([warmup, warmup, set()])], 90)).toBe(10);
  });

  it('uses the exercise timer before the set timer, like the logger', () => {
    expect(estimateWorkoutMinutes([exercise([set(600), set()], 60)], 90)).toBe(5);
    expect(estimateWorkoutMinutes([], 90)).toBeNull();
  });

  it('counts the prescribed time for timed sets', () => {
    const holds = exercise([{ ...set(0), repsText: '3 min' }, { ...set(0), repMax: 240 }]);
    holds.exerciseId = 'hold';
    expect(estimateWorkoutMinutes([holds], 0, [{ id: 'hold', trackingMode: 'duration' }])).toBe(5);
    holds.sets.push({ ...set(0), repMax: 480 });
    expect(estimateWorkoutMinutes([holds], 0, [{ id: 'hold', trackingMode: 'duration' }])).toBe(15);
  });

  it('rests between superset rounds and skips immediate partner handoffs', () => {
    const a = { ...exercise([set(), set(), set()], 180), sequenceGroup: 'A1' };
    const b = { ...exercise([set(), set(), set()], 180), sequenceGroup: 'A2' };
    expect(estimateWorkoutMinutes([a, b], 90)).toBe(10);
  });

  it('keeps superset warm-ups together before matching working rounds', () => {
    const warm = { ...set(600), warmup: true };
    const a = { ...exercise([warm, warm, set(180), set(180), set(180)], 180), sequenceGroup: 'A1' };
    const b = { ...exercise([set(180), set(180), set(180)], 180), sequenceGroup: 'A2' };
    // 8 sets × 40s = 320s + 3 rests (after A W2, B1, B2) × 180s = 540s -> 860s ≈ 14.3 min -> 15 min.
    // Buggy index-pairing adds extra rests between warm-ups and working sets (≈ 20+ min).
    expect(estimateWorkoutMinutes([a, b], 90)).toBe(15);
  });

  it('uses the preceding exercise rest between exercises and ignores empty rows', () => {
    expect(estimateWorkoutMinutes([exercise([set()], 600), exercise([]), exercise([set()])], 90)).toBe(10);
  });
});
