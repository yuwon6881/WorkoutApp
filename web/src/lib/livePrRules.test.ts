import { describe, expect, it } from 'vitest';
import type { LoggedSet, PreviousRepRecord, SessionExercise } from '../types';
import { checkLivePr, formatExercisePr, formatLivePr, isSameLift, recordLabel } from './livePr';

/// The open workout judges a record by the server's rules, so a set celebrated when it is logged
/// keeps its trophy once the workout is saved. Mirrors tests/PersonalRecordRulesTests.cs.
type Kind = { name: string; loadModel: PreviousRepRecord['loadModel']; resistanceMode: PreviousRepRecord['resistanceMode'] };
const BENCH: Kind = { name: 'Bench press', loadModel: 'external', resistanceMode: 'external' };
const PULL_UP: Kind = { name: 'Pull-Up', loadModel: 'full_bodyweight', resistanceMode: 'bodyweight' };
const WEIGHTED: Kind = { name: 'Weighted Pull-Up', loadModel: 'full_bodyweight', resistanceMode: 'added' };
const ASSISTED: Kind = { name: 'Assisted Pull-Up', loadModel: 'full_bodyweight', resistanceMode: 'assistance' };
const MACHINE: Kind = { name: 'My assisted dip machine', loadModel: 'external', resistanceMode: 'external' };

const set = (weightKg: number | null, reps: number, patch: Partial<LoggedSet> = {}): LoggedSet =>
  ({ id: `${weightKg}x${reps}`, position: 0, weightKg, reps, rpe: null, done: true, warmup: false, ...patch });

function lift(kind: Kind, sets: LoggedSet[], records: [number | null, number][] = [], best: number | null = null): SessionExercise {
  const { name, loadModel, resistanceMode } = kind;
  return { id: 'row', exerciseId: 'lift', name, position: 0, note: '', prescription: [], sequenceGroup: '', substitutions: [],
    progression: null, loadModel, previousBestE1rmKg: best, sets: sets.map(item => ({ ...item, resistanceMode })),
    previousRepRecords: records.map(([loadKg, reps]) => ({ loadModel, resistanceMode, loadKg, reps })) };
}
const newest = (exercise: SessionExercise) => checkLivePr(exercise, exercise.sets.length - 1)?.kind ?? null;

describe('rep records', () => {
  it.each([[10, 9, 'reps'], [10, 8, null], [null, 20, null]] as const)('added weight: +%s kg x %s', (kg, reps, kind) => {
    expect(newest(lift(WEIGHTED, [set(kg, reps)], [[10, 8]]))).toBe(kind);
  });

  it.each([[20, 11, 'reps'], [30, 9, null], [30, 11, 'reps']] as const)('less help is the harder set: %s kg x %s', (kg, reps, kind) => {
    expect(newest(lift(ASSISTED, [set(kg, reps)], [[20, 10], [30, 8]]))).toBe(kind);
    expect(newest(lift(MACHINE, [set(kg, reps)], [[20, 10], [30, 8]]))).toBe(kind);
  });

  it.each([[10, null], [12, null], [13, 'reps']] as const)('50 kg x %s after 60 kg x 12', (reps, kind) => {
    expect(newest(lift(BENCH, [set(50, reps)], [[60, 12], [50, 8]]))).toBe(kind);
  });

  it("does not count a back-off set below today's heavier one", () => {
    const records: [number, number][] = [[60, 8], [50, 8]];
    expect(newest(lift(BENCH, [set(60, 11), set(50, 10)], records))).toBeNull();
    expect(newest(lift(BENCH, [set(60, 11), set(50, 10), set(50, 12)], records))).toBe('reps');
  });

  it('starts a weight never used before without a record', () => {
    expect(newest(lift(BENCH, [set(55, 20)], [[60, 12], [50, 8]]))).toBeNull();
  });
});

describe('strength records', () => {
  const pounds = 225 / 2.2046226218;
  const estimate = (kg: number, reps: number) => kg * (1 + reps / 30);

  it('calls the same plates stored two ways a tie', () => {
    expect(newest(lift(BENCH, [set(pounds, 8)], [], estimate(102.058, 8)))).toBeNull();
    expect(newest(lift(BENCH, [set(pounds, 9)], [], estimate(102.058, 8)))).toBe('e1rm');
    expect(newest(lift(BENCH, [set(102.058, 8), set(pounds, 8)], [], estimate(90, 8)))).toBeNull();
  });
});

describe('rows of one exercise', () => {
  const row = (exerciseId: string | null, name: string): SessionExercise => ({ ...lift(BENCH, []), exerciseId, name });

  it('matches by library exercise, and by name only when neither row has one', () => {
    expect(isSameLift(row('a', 'Bench Press'), row('a', 'Barbell Bench Press'))).toBe(true);
    expect(isSameLift(row('a', 'Bench Press'), row('b', 'Bench Press'))).toBe(false);
    expect(isSameLift(row(null, 'Coach special'), row(null, 'coach  special'))).toBe(true);
    expect(isSameLift(row(null, 'Bench Press'), row('a', 'Bench Press'))).toBe(false);
  });
});

describe('the record in figures', () => {
  // Spaces inside a figure do not break, so a narrow screen never splits "62.5 kg × 10".
  const figure = (text: string) => text.replaceAll(' ', '\u00a0');
  const best = (prKind: LoggedSet['prKind']) => ({ isPr: true, prKind });
  const saved = (kind: Kind, sets: LoggedSet[], patch: Partial<SessionExercise>): SessionExercise => ({ ...lift(kind, sets), isPr: true, ...patch });

  it.each([
    [BENCH, 62.5, 10, '62.5 kg × 10'], [WEIGHTED, 10, 8, '+10 kg × 8'], [ASSISTED, 20, 9, '20 kg assist × 9'],
    [PULL_UP, null, 15, 'BW × 15'], [BENCH, null, 15, '15 reps']
  ] as const)('gives a rep best as its weight and reps (%o)', (kind, kg, reps, text) => {
    const exercise = saved(kind, [set(kg, reps, best('reps'))], { prKind: 'reps', prReps: reps });
    expect(formatExercisePr(exercise, 'kg')).toBe(figure(text));
    expect(formatLivePr(exercise, exercise.sets[0], { kind: 'reps', e1rm: null, reps, heaviest: false, longest: false }, 'kg'))
      .toEqual({ title: 'New rep best', exercise: kind.name, figures: figure(text) });
  });

  it('gives a strength best as its estimate, to one decimal place in either unit', () => {
    const exercise = saved(BENCH, [], { prKind: 'e1rm', prE1rmKg: 40 * (1 + 10 / 30) });
    expect(formatExercisePr(exercise, 'kg')).toBe(figure('53.3 kg est. 1RM'));
    expect(formatExercisePr(exercise, 'lb')).toBe(figure('117.6 lb est. 1RM'));
  });

  it('gives both figures, each per side where the weight is', () => {
    const exercise = saved(BENCH, [set(62.5, 10, best('both'))], { prKind: 'both', prE1rmKg: 250 / 3, prReps: 10, weightBasis: 'per_side' });
    expect(formatExercisePr(exercise, 'kg')).toBe(`${figure('83.3 kg/side est. 1RM')} · ${figure('62.5 kg/side × 10')}`);
    expect(formatLivePr(exercise, exercise.sets[0], { kind: 'both', e1rm: 250 / 3, reps: 10, heaviest: false, longest: false }, 'kg'))
      .toEqual({ title: 'New strength and rep best', exercise: 'Bench press', figures: `${figure('83.3 kg/side est. 1RM')} · ${figure('62.5 kg/side × 10')}` });
  });

  it('shows the hardest of several rep bests, never a set that is not one', () => {
    const several = [set(70, 6), set(60, 11, best('reps')), set(60, 12, best('both')), set(50, 15, best('reps'))];
    expect(formatExercisePr(saved(BENCH, several, { prKind: 'reps', prReps: 15 }), 'kg')).toBe(figure('60 kg × 12'));
    const helped = [set(30, 12, best('reps')), set(20, 11, best('reps'))];
    expect(formatExercisePr(saved(ASSISTED, helped, { prKind: 'reps', prReps: 12 }), 'kg')).toBe(figure('20 kg assist × 11'));
  });

  it('says what it can when a record was saved without its set or its figures', () => {
    expect(formatExercisePr(saved(BENCH, [], { prKind: 'reps', prReps: 15 }), 'kg')).toBe(figure('15 reps'));
    expect(formatExercisePr(saved(BENCH, [], { prKind: 'both' }), 'kg')).toBe('Strength and rep best');
    expect(formatExercisePr(saved(BENCH, [], {}), 'kg')).toBe('Personal best');
  });

  it('names the kind of best a set is', () => {
    expect((['reps', 'e1rm', 'both', undefined] as const).map(prKind => recordLabel(lift(BENCH, []), { prKind })))
      .toEqual(['Rep best', 'Strength best', 'Strength and rep best', 'Personal best']);
  });
});
