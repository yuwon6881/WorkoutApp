import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import { sameJson, sameWorkoutEdits, sameWorkoutNonSetEdits } from './workoutRecoveryComparison';

const workout = () => ({
  id: 'session', active: true, note: '', startedAt: '2027-01-02T10:00:00Z', finishedAt: null, pausedSeconds: 0,
  exercises: ['bench', 'row'].map((id, position) => ({
    id, exerciseId: id, name: id, note: '', position, sequenceGroup: '', loadModel: 'external', restSeconds: 90, progression: { rule: 'double', step: 2.5 },
    prescription: [{ repMin: 8, repMax: 10, targetRpe: 8, sourcePage: null }, { repMin: 8, repMax: 10, targetRpe: 8 }],
    sets: [0, 1].map(index => ({ id: `${id}-${index}`, position: index, weightKg: 60, reps: null, rpe: 8, done: false, warmup: false, resistanceMode: 'external' }))
  }))
}) as unknown as Session;
type Loose = { [key: string]: Loose & Loose[] };
const changed = (change: (session: Loose) => void) => { const copy = workout(); change(copy as unknown as Loose); return copy; };

describe('the same workout', () => {
  it('is the same however it is written: another copy, a missing field, or another spelling of the time', () => {
    const same = changed(session => {
      (session as Record<string, unknown>).startedAt = '2027-01-02T10:00:00.000+00:00';
      (session.exercises[0].sets[0] as Record<string, unknown>).durationSeconds = null;
      (session.exercises[0].sets[0] as Record<string, unknown>).suggestion = { weightKg: 62.5 };
      (session.exercises[0].prescription[1] as Record<string, unknown>).sourcePage = null;
    });
    expect(sameWorkoutEdits(workout(), same)).toBe(true);
    expect(sameWorkoutNonSetEdits(workout(), same)).toBe(true);
  });

  it.each([
    ['a logged weight', 'set', (s: Loose) => { (s.exercises[1].sets[1] as Record<string, unknown>).weightKg = 62.5; }],
    ['a tick', 'set', (s: Loose) => { (s.exercises[0].sets[0] as Record<string, unknown>).done = true; }],
    ['a note', 'plan', (s: Loose) => { (s.exercises[0] as Record<string, unknown>).note = 'Pause'; }],
    ['a rest', 'plan', (s: Loose) => { (s.exercises[1] as Record<string, unknown>).restSeconds = 120; }],
    ['a target', 'plan', (s: Loose) => { (s.exercises[1].prescription[0] as Record<string, unknown>).repMax = 12; }],
    ['a set taken out', 'plan', (s: Loose) => { s.exercises[0].sets.pop(); }],
    ['the order', 'plan', (s: Loose) => { s.exercises.reverse(); }]
  ])('is not the same after %s', (_name, kind, change) => {
    expect(sameWorkoutEdits(workout(), changed(change))).toBe(false);
    expect(sameWorkoutNonSetEdits(workout(), changed(change))).toBe(kind === 'set');
  });

  it('tells a pause and a finish apart from none', () => {
    expect(sameWorkoutEdits(workout(), { ...workout(), pausedAt: '2027-01-02T10:05:00Z' })).toBe(false);
    expect(sameWorkoutEdits(workout(), { ...workout(), active: false, finishedAt: '2027-01-02T11:00:00Z' })).toBe(false);
  });
});

describe('equal as JSON', () => {
  it.each([
    [{ a: 1, b: undefined }, { a: 1 }, true], [{ a: 1 }, { a: 1, b: undefined }, true], [{ a: 1 }, { a: 1, b: null }, false],
    [{ a: null }, {}, false], [[1, 2], [1, 2], true], [[1, 2], [2, 1], false], [[], {}, false], [{ a: [{ b: 1 }] }, { a: [{ b: 1 }] }, true],
    [{ a: [{ b: 1 }] }, { a: [{ b: 2 }] }, false], [null, undefined, false], ['1', 1, false]
  ])('%o and %o', (left, right, same) => { expect(sameJson(left, right)).toBe(same); });
});
