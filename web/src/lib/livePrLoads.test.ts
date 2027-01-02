import { describe, expect, it } from 'vitest';
import type { LoggedSet, PreviousRepRecord, SessionExercise } from '../types';
import { checkLivePr, exerciseRecord, formatExercisePr, formatLivePr, recordLabel } from './livePr';

/// The heaviest weight and the longest hold, judged for the open workout by the server's rules.
/// Mirrors tests/HeaviestAndLongestRecordTests.cs.
type Kind = { name: string; loadModel: PreviousRepRecord['loadModel']; resistanceMode: PreviousRepRecord['resistanceMode'] };
const BENCH: Kind = { name: 'Bench press', loadModel: 'external', resistanceMode: 'external' };
const WEIGHTED: Kind = { name: 'Weighted Pull-Up', loadModel: 'full_bodyweight', resistanceMode: 'added' };
const ASSISTED: Kind = { name: 'Assisted Pull-Up', loadModel: 'full_bodyweight', resistanceMode: 'assistance' };
const MACHINE: Kind = { name: 'My assisted dip machine', loadModel: 'external', resistanceMode: 'external' };
const PULL_UP: Kind = { name: 'Pull-Up', loadModel: 'full_bodyweight', resistanceMode: 'bodyweight' };
const PLANK: Kind = { name: 'Plank', loadModel: 'reps_only', resistanceMode: 'reps_only' };
const HANG: Kind = { name: 'Dead Hang', loadModel: 'full_bodyweight', resistanceMode: 'bodyweight' };
const CARRY: Kind = { name: "Farmer's Walk", loadModel: 'external', resistanceMode: 'external' };

const set = (weightKg: number | null, reps: number, patch: Partial<LoggedSet> = {}): LoggedSet =>
  ({ id: `${weightKg}x${reps}`, position: 0, weightKg, reps, rpe: null, done: true, warmup: false, ...patch });
const hold = (weightKg: number | null, durationSeconds: number, patch: Partial<LoggedSet> = {}): LoggedSet =>
  ({ ...set(weightKg, 0, patch), reps: null, durationSeconds });

type Bests = { reps?: [number | null, number][]; holds?: [number | null, number][]; strength?: number };
function lift({ name, loadModel, resistanceMode }: Kind, sets: LoggedSet[], { reps = [], holds = [], strength }: Bests = {}): SessionExercise {
  return { id: 'row', exerciseId: 'lift', name, position: 0, note: '', prescription: [], sequenceGroup: '', substitutions: [],
    progression: null, loadModel, previousBestE1rmKg: strength ?? null, sets: sets.map(item => ({ ...item, resistanceMode })),
    previousRepRecords: reps.map(([loadKg, count]) => ({ loadModel, resistanceMode, loadKg, reps: count })),
    previousHoldRecords: holds.map(([loadKg, seconds]) => ({ loadModel, resistanceMode, loadKg, seconds })) };
}
/// What the last set earned, in the words the server's tests use.
function marks(exercise: SessionExercise, elsewhere: SessionExercise[] = []): string {
  const record = checkLivePr(exercise, exercise.sets.length - 1, elsewhere);
  return record ? [record.kind, record.heaviest && 'heaviest', record.longest && 'longest'].filter(Boolean).join(' ') : '';
}

describe('heaviest weight', () => {
  const history: Bests = { reps: [[100, 8]], strength: 100 * (1 + 8 / 30) };

  it.each([[105, 1, 'heaviest'], [105, 8, 'e1rm heaviest'], [100, 9, 'both'], [95, 3, '']] as const)('%s kg x %s after 100 kg x 8', (kg, reps, earned) => {
    expect(marks(lift(BENCH, [set(kg, reps)], history))).toBe(earned);
  });

  it('is announced at each step up, and never for the same weight twice', () => {
    expect(marks(lift(BENCH, [set(102.5, 1)], history))).toBe('heaviest');
    expect(marks(lift(BENCH, [set(102.5, 1), set(105, 1)], history))).toBe('heaviest');
    expect(marks(lift(BENCH, [set(105, 1), set(105, 2)], history))).toBe('');
    expect(marks(lift(BENCH, [set(102.5, 1)], history), [lift(BENCH, [set(105, 1)], history)])).toBe('');
  });

  it('needs an earlier workout, and counts neither a warm-up nor the same plates stored two ways', () => {
    expect(marks(lift(BENCH, [set(80, 5)]))).toBe('');
    expect(marks(lift(BENCH, [set(120, 1, { warmup: true })], history))).toBe('');
    expect(marks(lift(BENCH, [set(120, 1, { warmup: true }), set(105, 1)], history))).toBe('heaviest');
    expect(marks(lift(BENCH, [set(225 / 2.2046226218, 5)], { reps: [[102.058, 8]] }))).toBe('');
  });

  it('reads added weight and help as entered, and never bodyweight alone', () => {
    expect(marks(lift(WEIGHTED, [set(12.5, 5)], { reps: [[10, 8]] }))).toBe('heaviest');
    expect(marks(lift(WEIGHTED, [set(null, 5)], { reps: [[10, 8]] }))).toBe('');
    for (const kind of [ASSISTED, MACHINE]) {
      expect(marks(lift(kind, [set(15, 5)], { reps: [[20, 8]] }))).toBe('heaviest');
      expect(marks(lift(kind, [set(25, 5)], { reps: [[20, 8]] }))).toBe('');
    }
    expect(marks(lift(PULL_UP, [set(null, 5)], { reps: [[null, 12]] }))).toBe('');
  });

  it('does not compare a weight measured another way', () => {
    const exercise = lift(BENCH, [set(50, 8)]);
    expect(marks({ ...exercise, previousRepRecords: [{ loadModel: 'full_bodyweight', resistanceMode: 'added', loadKg: 10, reps: 8 }] })).toBe('');
  });
});

describe('longest hold', () => {
  it.each([PLANK, HANG])('beats every earlier second ($name)', kind => {
    expect(marks(lift(kind, [hold(null, 61)], { holds: [[null, 60]] }))).toBe('longest');
    expect(marks(lift(kind, [hold(null, 60)], { holds: [[null, 60]] }))).toBe('');
    expect(marks(lift(kind, [hold(null, 70), hold(null, 70)], { holds: [[null, 60]] }))).toBe('');
    expect(marks(lift(kind, [hold(null, 300)]))).toBe('');
  });

  it.each([[30, 61, ''], [30, 91, 'longest'], [40, 91, 'longest'], [35, 60, ''], [45, 20, 'heaviest'], [null, 300, '']] as const)(
    'with weight: %s kg for %s s after 30 kg for 60 s and 40 kg for 90 s', (kg, seconds, earned) => {
      expect(marks(lift(CARRY, [hold(kg, seconds)], { holds: [[30, 60], [40, 90]] }))).toBe(earned);
    });

  it('never compares seconds with reps, or estimates strength from a hold', () => {
    const both: Bests = { reps: [[60, 12]], holds: [[80, 45]], strength: 84 };
    expect(marks(lift(BENCH, [hold(80, 45)], { ...both, holds: [] }))).toBe('');
    expect(marks(lift(BENCH, [hold(80, 46)], both))).toBe('longest');
    expect(marks(lift(BENCH, [hold(60, 50), set(60, 13)], both))).toBe('reps');
    expect(marks(lift(BENCH, [set(70, 12)], both))).toBe('e1rm heaviest');
  });
});

describe('heaviest and longest in words', () => {
  const figure = (text: string) => text.replaceAll(' ', '\u00a0');
  const saved = (kind: Kind, sets: LoggedSet[], patch: Partial<SessionExercise> = {}): SessionExercise => ({ ...lift(kind, sets), isPr: true, ...patch });
  const heaviest = { isPr: true, prHeaviest: true }, longest = { isPr: true, prLongest: true };

  it.each([
    [BENCH, set(100, 1, heaviest), 'Heaviest 100 kg', '100 kg × 1', 'heaviest weight'],
    [WEIGHTED, set(12.5, 5, heaviest), 'Heaviest +12.5 kg', '+12.5 kg × 5', 'heaviest weight'],
    [ASSISTED, set(15, 8, heaviest), 'Lowest assist 15 kg', '15 kg assist × 8', 'lowest assistance'],
    [CARRY, hold(45, 20, heaviest), 'Heaviest 45 kg', '45 kg · 0:20', 'heaviest weight'],
    [PLANK, hold(null, 90, longest), 'Longest 1:30', '1:30', 'longest hold'],
    [HANG, hold(null, 70, longest), 'Longest 1:10', 'BW · 1:10', 'longest hold'],
    [CARRY, hold(40, 45, longest), 'Longest 0:45 at 40 kg', '40 kg · 0:45', 'longest hold']
  ] as const)('%o', (kind, item, line, detail, title) => {
    const exercise = saved(kind, [item]);
    expect(formatExercisePr(exercise, 'kg')).toBe(figure(line));
    const live = { kind: null, e1rm: null, reps: null, heaviest: Boolean(item.prHeaviest), longest: Boolean(item.prLongest) };
    expect(formatLivePr(exercise, exercise.sets[0], live, 'kg')).toEqual({ title: `New ${title}`, exercise: kind.name, figures: figure(detail) });
  });

  it('puts the weight before the other figures', () => {
    const exercise = saved(BENCH, [set(100, 1, heaviest), set(80, 12, { isPr: true, prKind: 'both' })], { prKind: 'both', prE1rmKg: 112, prReps: 12 });
    expect(formatExercisePr(exercise, 'kg')).toBe(['Heaviest 100 kg', '112 kg est. 1RM', '80 kg × 12'].map(figure).join(' · '));
    expect(recordLabel(exercise, exerciseRecord(exercise))).toBe('Strength, weight and rep best');
    expect(recordLabel(exercise, exercise.sets[0])).toBe('Heaviest weight');
  });

  it('names one set that is both the strongest and the heaviest, with help called help', () => {
    const live = { kind: 'e1rm' as const, e1rm: 126, reps: null, heaviest: true, longest: false };
    expect(formatLivePr(lift(BENCH, []), set(105, 6), live, 'kg'))
      .toEqual({ title: 'New strength and weight best', exercise: 'Bench press', figures: `${figure('126 kg est. 1RM')} · ${figure('105 kg × 6')}` });
    expect(recordLabel(lift(ASSISTED, []), { prKind: 'e1rm', prHeaviest: true })).toBe('Strength and assistance best');
  });
});
