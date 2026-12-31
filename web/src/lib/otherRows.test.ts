import { describe, expect, it } from 'vitest';
import type { LoggedSet, Session, SessionExercise, SetPrescription, SetProgressionSuggestion } from '../types';
import { emptyProvenance } from './fillProvenance';
import { withLoggedSetEdit } from './liveAdjustment';
import { noteAimedResults, withOtherResultsAimed } from './otherDeviceResults';
import { withSetRemovedAndReaim } from './setListEdits';

const plan = (low: number | null, high: number | null, rir: string | null, overrides: Partial<SetPrescription> = {}): SetPrescription => ({
  repMin: low, repMax: high, targetRpe: null, restSeconds: 90, tempo: null, loadText: null, notes: null,
  repsText: null, restText: null, rir, warmup: false, repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted', ...overrides
});

const start = (load: number | null, reps: number, overrides: Partial<SetProgressionSuggestion> = {}): SetProgressionSuggestion => ({
  suggestedLoadKg: load, suggestedReps: reps, reason: 'No comparable completed set found.', sourceSessionId: null, sourceDate: null, progressionMode: 'normal',
  nutritionContextRevision: null, isBodyweightAdjustment: false, suggestedSystemLoadKg: null, resistanceMode: 'external', ...overrides
});

/// A set as the server sends it to a row with no history: the program's reps, no load and no effort.
const first = (id: string, planned: SetPrescription): LoggedSet => ({
  id, position: 0, weightKg: null, reps: planned.repsText ? null : planned.repMin, rpe: null, rir: null, done: false, warmup: false,
  suggestion: start(null, planned.repMin ?? 0)
});
/// One that starts from a suggestion with history behind it.
const started = (id: string, load: number, reps: number, rir: string, fromOtherGym = false): LoggedSet => ({
  ...first(id, plan(reps, reps, rir)), weightKg: load, rpe: 10 - Number(rir), rir,
  suggestion: start(load, reps, { sourceSessionId: 'last', sourceDate: '2026-11-21T10:00:00Z', fromOtherGym })
});

const row = (id: string, plans: SetPrescription[], sets = plans.map((item, index) => first(`${id}${index}`, item)), overrides: Partial<SessionExercise> = {}) => ({
  id, exerciseId: 'pec-deck', name: 'Weight-Stack 1-Arm Reverse Pec Deck', loadModel: 'external', loadStepKg: 2.5, availableLoadsKg: null,
  prescription: plans, sets: sets.map((set, position) => ({ ...set, position })), ...overrides
} as unknown as SessionExercise);
const workout = (...exercises: SessionExercise[]) => ({ id: 's', active: true, templateId: 'day', programId: null, exercises } as unknown as Session);

const edit = (draft: Session, ei: number, si: number, patch: Partial<LoggedSet>, log = emptyProvenance()) => {
  const next = withLoggedSetEdit(draft, ei, si, patch, [], 'kg', true, log.filled, log.copied, undefined, log.manual)!;
  noteAimedResults(log, next);
  return next;
};
const done = (weightKg: number, reps: number, rir: string): Partial<LoggedSet> =>
  ({ done: true, weightKg, reps, rir, rpe: rir === '5+' ? null : 10 - Number(rir) });
const inputs = (draft: Session, ei: number) => draft.exercises[ei].sets.map(({ weightKg, reps, rir }) => [weightKg, reps, rir ?? null]);

const twenty = plan(20, 20, '0');
const ten = plan(10, 10, '0');

describe('a movement planned in two rows', () => {
  it('starts the later row from the set logged in the first one, at its own reps and reserve', () => {
    expect(inputs(edit(workout(row('a', [twenty]), row('b', [ten])), 0, 0, done(19, 20, '3')), 1)).toEqual([[24, 10, '1']]);
    const same = plan(8, 12, '2');
    expect(inputs(edit(workout(row('a', [same]), row('b', [same, same])), 0, 0, done(60, 10, '2')), 1)).toEqual([[60, 10, '2'], [60, 10, '2']]);
  });

  it('lands on a weight the gym lists', () => {
    const listed = { availableLoadsKg: [5, 12, 19, 26, 33], loadStepKg: 0 };
    const [[load]] = inputs(edit(workout(row('a', [twenty], undefined, listed), row('b', [ten], undefined, listed)), 0, 0, done(19, 20, '3')), 1);
    expect(load).toBe(26);
  });

  it('reads the logged set planned most like it, and of equals the last', () => {
    const [heavy, light] = [plan(5, 5, '2'), plan(10, 10, '2')];
    const log = emptyProvenance();
    let draft = edit(workout(row('a', [heavy, light, light]), row('b', [heavy, light])), 0, 0, done(100, 5, '2'), log);
    expect(inputs(draft, 1)[0]).toEqual([100, 5, '2']);
    draft = edit(draft, 0, 1, done(80, 10, '2'), log);
    expect(inputs(draft, 1)).toEqual([[100, 5, '2'], [80, 10, '2']]);
    draft = edit(draft, 0, 2, done(75, 10, '2'), log);
    expect(inputs(draft, 1)).toEqual([[100, 5, '2'], [75, 10, '2']]);
  });

  it('leaves a row with its own history to it', () => {
    const later = row('b', [ten], [started('b0', 30, 10, '0')]);
    expect(edit(workout(row('a', [twenty]), later), 0, 0, done(19, 20, '3')).exercises[1]).toBe(later);
  });

  it('takes over a start that came from another gym, and gives it back when the set is unticked', () => {
    const target = plan(4, 6, '1');
    const log = emptyProvenance();
    const draft = workout(row('a', [target], [started('a0', 97.5, 4, '1', true)]), row('b', [target], [started('b0', 97.5, 4, '1', true)]));
    const logged = edit(draft, 0, 0, done(120, 7, '1'), log);
    expect(inputs(logged, 1)).toEqual([[120, 6, '1']]);
    expect(inputs(edit(logged, 0, 0, { done: false }, log), 1)).toEqual([[97.5, 4, '1']]);
  });

  it('follows a correction, and goes blank again when nothing is left logged', () => {
    const log = emptyProvenance();
    const logged = edit(workout(row('a', [ten]), row('b', [ten])), 0, 0, done(20, 10, '0'), log);
    expect(inputs(logged, 1)).toEqual([[20, 10, '0']]);
    const corrected = edit(logged, 0, 0, { weightKg: 30 }, log);
    expect(inputs(corrected, 1)).toEqual([[30, 10, '0']]);
    expect(inputs(edit(corrected, 0, 0, { done: false }, log), 1)).toEqual([[null, 10, null]]);
  });

  it('re-aims the later row when a logged set of the first is removed', () => {
    const log = emptyProvenance();
    let draft = edit(workout(row('a', [ten, ten]), row('b', [ten])), 0, 0, done(20, 10, '0'), log);
    draft = edit(draft, 0, 1, done(30, 10, '0'), log);
    expect(inputs(draft, 1)).toEqual([[30, 10, '0']]);
    expect(inputs(withSetRemovedAndReaim(draft, 0, 1, [], 'kg', true, log)!.next, 1)).toEqual([[20, 10, '0']]);
  });

  it('never replaces what the lifter typed', () => {
    const log = emptyProvenance();
    const typed = edit(workout(row('a', [twenty]), row('b', [ten, ten])), 1, 0, { weightKg: 40 }, log);
    expect(inputs(typed, 1).map(([load]) => load)).toEqual([40, 40]);
    expect(inputs(edit(typed, 0, 0, done(19, 20, '3'), log), 1)).toEqual(inputs(typed, 1));
    const reps = emptyProvenance();
    const counted = edit(workout(row('a', [twenty]), row('b', [ten])), 1, 0, { reps: 12 }, reps);
    expect(inputs(edit(counted, 0, 0, done(19, 20, '3'), reps), 1)[0][1]).toBe(12);
  });

  it('hands over to the first set logged in the row itself', () => {
    const log = emptyProvenance();
    let draft = edit(workout(row('a', [twenty]), row('b', [ten, ten])), 0, 0, done(19, 20, '3'), log);
    draft = edit(draft, 1, 0, done(33, 11, '0'), log);
    expect(inputs(draft, 1)[1]).toEqual([33, 10, '0']);
    // More sets in the first row no longer move it.
    expect(inputs(edit(draft, 0, 0, { weightKg: 12 }, log), 1)).toEqual(inputs(draft, 1));
  });

  it('keeps each technique, and warm-ups, to their own kind', () => {
    const drop = plan(10, 10, '0', { notes: 'Drop set' });
    const warmup = plan(10, 10, null, { warmup: true });
    expect(inputs(edit(workout(row('a', [drop]), row('b', [ten, drop])), 0, 0, done(20, 10, '0')), 1)).toEqual([[null, 10, null], [20, 10, '0']]);
    const warm = row('a', [warmup], [{ ...first('a0', warmup), warmup: true }]);
    expect(inputs(edit(workout(warm, row('b', [ten])), 0, 0, done(20, 10, '0')), 1)).toEqual([[null, 10, null]]);
  });

  it('leaves percentage sets to the one-rep max', () => {
    expect(inputs(edit(workout(row('a', [ten]), row('b', [plan(5, 5, '2', { loadText: '80%' })])), 0, 0, done(60, 10, '0')), 1)).toEqual([[null, 5, null]]);
  });

  it('gives a set for as many reps as possible, or a loaded hold, the load alone', () => {
    const open = plan(1, 1, '0', { repsText: 'AMRAP' });
    expect(inputs(edit(workout(row('a', [ten]), row('b', [open])), 0, 0, done(20, 10, '0')), 1)).toEqual([[20, null, null]]);
    const hold = { trackingMode: 'duration' } as Partial<SessionExercise>;
    const held = (id: string) => row(id, [plan(30, 30, null)], [{ ...first(`${id}0`, plan(30, 30, null)), reps: null, suggestion: null }], hold);
    expect(inputs(edit(workout(held('a'), held('b')), 0, 0, { done: true, weightKg: 32, durationSeconds: 30 }), 1)).toEqual([[32, null, null]]);
  });

  it('moves the reps alone where there is no weight to move', () => {
    const [eight, six] = [plan(8, 12, '1'), plan(6, 12, '1')];
    const pullUps = { name: 'Pull-Up', loadModel: 'full_bodyweight' } as Partial<SessionExercise>;
    expect(inputs(edit(workout(row('a', [eight], undefined, pullUps), row('b', [six], undefined, pullUps)), 0, 0, { done: true, reps: 9, rir: '1', rpe: 9 }), 1)).toEqual([[null, 9, '1']]);
    const assisted = { name: 'Assisted Dip Machine' } as Partial<SessionExercise>;
    expect(inputs(edit(workout(row('a', [eight], undefined, assisted), row('b', [six], undefined, assisted)), 0, 0, done(40, 9, '1')), 1)).toEqual([[40, 9, '1']]);
  });

  it('aims a weighted bodyweight row through the frozen bodyweight', () => {
    const dips = { name: 'Weighted Dip', loadModel: 'full_bodyweight' } as Partial<SessionExercise>;
    const [five, tenAtTwo] = [plan(5, 5, '2'), plan(10, 10, '2')];
    const draft = { ...workout(row('a', [five], undefined, dips), row('b', [tenAtTwo], undefined, dips)), bodyWeight: { referenceKg: 80 } } as unknown as Session;
    const [[load, reps]] = inputs(edit(draft, 0, 0, done(30, 5, '2')), 1);
    // 110 kg for five is about 97 kg for ten.
    expect([load, reps]).toEqual([17.5, 10]);
  });

  it('reads only the same exercise in a planned workout', () => {
    const other = row('b', [ten], undefined, { exerciseId: 'cable-fly' });
    expect(edit(workout(row('a', [ten]), other), 0, 0, done(20, 10, '0')).exercises[1]).toBe(other);
    const written = (id: string, name: string) => row(id, [ten], undefined, { exerciseId: null, name });
    expect(inputs(edit(workout(written('a', 'Cable row'), written('b', 'cable row ')), 0, 0, done(20, 10, '0')), 1)).toEqual([[20, 10, '0']]);
    const empty = { ...workout(row('a', [ten]), row('b', [ten])), manual: true };
    expect(inputs(edit(empty, 0, 0, done(20, 10, '0')), 1)).toEqual([[null, 10, null]]);
  });

  it('reads sets logged on another device, or before this version, once', () => {
    const draft = workout(row('a', [twenty]), row('b', [ten]));
    const logged = { ...draft, exercises: draft.exercises.map((exercise, index) => index ? exercise
      : { ...exercise, sets: [{ ...exercise.sets[0], ...done(19, 20, '3') }] }) } as Session;
    const log = emptyProvenance();
    // An earlier version noted the first row's results and nothing for the later one.
    log.results.set('a', 'a0:19:20:7:3').set('b', '');
    const shown = withOtherResultsAimed(logged, log, [], 'kg', true);
    expect(inputs(shown, 1)).toEqual([[24, 10, '1']]);
    noteAimedResults(log, shown);
    expect(withOtherResultsAimed(shown, log, [], 'kg', true)).toBe(shown);
  });
});
