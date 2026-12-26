import { describe, expect, it } from 'vitest';
import type { LoggedSet, Session, SetPrescription, SetProgressionSuggestion } from '../types';
import { reaimLoadBand, withLoadBandTargets } from './loadBand';
import { targetReserve, withLiveAdjustment, withLoggedSetEdit, type FilledInputsLog, type LoadGrid } from './liveAdjustment';

const grid: LoadGrid = { stepKg: 2.5, availableLoadsKg: null };

const plan = (overrides: Partial<SetPrescription> = {}): SetPrescription => ({
  repMin: 8, repMax: 12, targetRpe: null, restSeconds: 120, tempo: null, loadText: null, notes: null,
  repsText: null, restText: null, rir: '2', warmup: false,
  repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted', ...overrides
});

const suggestion = (load: number | null, reps: number): SetProgressionSuggestion => ({
  suggestedLoadKg: load, suggestedReps: reps, reason: 'Progress.', sourceSessionId: 'last', sourceDate: '2026-10-05T10:00:00Z',
  progressionMode: 'normal', nutritionContextRevision: null, isBodyweightAdjustment: false, suggestedSystemLoadKg: null, resistanceMode: 'external'
});

const set = (id: string, position: number, load: number, reps: number, overrides: Partial<LoggedSet> = {}): LoggedSet => ({
  id, position, weightKg: load, reps, rpe: 8, rir: '2', done: false, warmup: false, suggestion: suggestion(load, reps), ...overrides
});

const draftWith = (sets: LoggedSet[], prescription: SetPrescription = plan()): Session => ({
  id: 's', exercises: [{
    id: 'e', exerciseId: 'bench', name: 'Bench press', loadModel: 'external', sets, prescription: sets.map(() => prescription)
  }]
} as unknown as Session);

const logged = (draft: Session, index: number, patch: Partial<LoggedSet>): Session => ({
  ...draft,
  exercises: draft.exercises.map(exercise => ({
    ...exercise, sets: exercise.sets.map((item, i) => i === index ? { ...item, done: true, ...patch } : item)
  }))
});

const adjust = (draft: Session, index = 0, filled: FilledInputsLog = new Map()) =>
  withLiveAdjustment(draft, 0, index, grid, true, filled).exercises[0].sets;

const three = () => draftWith([set('a', 0, 60, 10), set('b', 1, 60, 10), set('c', 2, 60, 10)]);

describe('withLiveAdjustment', () => {
  it('applies a new available-weight rule to existing prefills while preserving manual and logged weights', () => {
    const draft = logged(draftWith([set('a', 0, 60, 10), set('b', 1, 60, 10),
      set('c', 2, 60, 10), set('manual', 3, 60, 10, { weightKg: 62.5 })]), 0, {});
    const updated = withLiveAdjustment(draft, 0, null, { stepKg: 0, availableLoadsKg: [40, 55] }, true, new Map());
    expect(updated.exercises[0].sets.map(item => item.weightKg)).toEqual([60, 55, 55, 62.5]);
    expect(updated.exercises[0].sets[1].suggestion?.suggestedLoadKg).toBe(60);
  });

  it('re-aims untouched percentage sets at the selected band end without slot history', () => {
    const start = suggestion(60, 10);
    const band = { ...start, sourceSessionId: null, sourceDate: null,
      percentBand: { lowerKg: 55, middleKg: 60, upperKg: 65 } };
    const draft = draftWith([
      set('a', 0, 60, 10, { suggestion: band }),
      set('b', 1, 60, 10, { suggestion: band }),
      set('manual', 2, 62.5, 10, { suggestion: band })
    ], plan({ loadText: '75-85%' }));
    const upper = withLoadBandTargets(reaimLoadBand(draft, 'upper'), 'upper');
    const adjusted = adjust(logged(upper, 0, { reps: 9 }));
    expect(adjusted[1]).toMatchObject({ weightKg: 65, reps: 9 });
    expect(adjusted[2]).toMatchObject({ weightKg: 62.5, reps: 10 });
  });

  it('does not substitute a first-set load when a later percentage target is unresolved', () => {
    const draft = draftWith([
      set('a', 0, 60, 10, { done: true, suggestion: null }),
      set('b', 1, 60, 10, { weightKg: null, reps: null, rpe: null, rir: null, suggestion: null })
    ]);
    draft.exercises[0].prescription[1] = plan({ loadText: '80%' });
    expect(adjust(draft)[1].weightKg).toBeNull();
  });

  it('updates a prefilled weight even before the first set is logged', () => {
    const updated = withLiveAdjustment(three(), 0, null, { stepKg: 0, availableLoadsKg: [10, 25] }, true, new Map());
    expect(updated.exercises[0].sets.map(item => item.weightKg)).toEqual([25, 25, 25]);
  });

  it('leaves later sets alone when the logged set was on plan', () => {
    const draft = logged(three(), 0, { reps: 10, rpe: 8, rir: '2' });
    expect(withLiveAdjustment(draft, 0, 0, grid, true, new Map())).toBe(draft);
  });

  it('follows even a one-rep miss, since every logged set re-aims the rest', () => {
    const sets = adjust(logged(three(), 0, { reps: 9, rpe: 8, rir: '2' }));
    expect(sets[1]).toMatchObject({ weightKg: 60, reps: 9, rir: '2' });
    expect(sets[2]).toMatchObject({ weightKg: 60, reps: 9, rir: '2' });
  });

  describe('carrying the session\'s fade forward', () => {
    // 27.5 kg × 16 planned at 1 RIR in a 15-20 range, as on a cable face pull.
    const facePull = () => draftWith([0, 1, 2, 3].map(i => set(`f${i}`, i, 27.5, 16, { rpe: 9, rir: '1' })), plan({ repMin: 15, repMax: 20, rir: '1' }));

    it('projects one rep fewer per set when reserve fell a rep from set to set at the same reps', () => {
      const filled: FilledInputsLog = new Map();
      const first = withLiveAdjustment(logged(facePull(), 0, { reps: 16, rpe: 8, rir: '2' }), 0, 0, grid, true, filled);
      const second = withLiveAdjustment(logged(first, 1, { weightKg: 27.5, reps: 16, rpe: 9, rir: '1' }), 0, 1, grid, true, filled);
      const sets = second.exercises[0].sets;
      expect(sets[2]).toMatchObject({ weightKg: 27.5, reps: 15, rir: '1' });
      // A rep under the range costs less than a 2.5 kg step is worth (about 4.5 reps here), so the load stays.
      expect(sets[3]).toMatchObject({ weightKg: 27.5, reps: 14, rir: '1' });
    });

    it('drops to a lighter load when that lands closer to the target than reps under the range', () => {
      const fine: LoadGrid = { stepKg: 0.5, availableLoadsKg: null };
      const filled: FilledInputsLog = new Map();
      const first = withLiveAdjustment(logged(facePull(), 0, { reps: 16, rpe: 8, rir: '2' }), 0, 0, fine, true, filled);
      const second = withLiveAdjustment(logged(first, 1, { weightKg: 27.5, reps: 16, rpe: 9, rir: '1' }), 0, 1, fine, true, filled);
      const fourth = second.exercises[0].sets[3];
      expect(fourth.weightKg).toBeLessThan(27.5);
      expect(fourth.reps).toBeGreaterThanOrEqual(15);
    });

    it('does not assume a session getting easier keeps getting easier', () => {
      const filled: FilledInputsLog = new Map();
      const first = withLiveAdjustment(logged(facePull(), 0, { reps: 16, rpe: 10, rir: '0' }), 0, 0, grid, true, filled);
      const second = withLiveAdjustment(logged(first, 1, { weightKg: first.exercises[0].sets[1].weightKg, reps: 16, rpe: 9, rir: '1' }), 0, 1, grid, true, filled);
      expect(second.exercises[0].sets[2]).toMatchObject({ weightKg: 27.5, reps: 16, rir: '1' });
    });
  });

  it('returns the later sets to the program fill when the set that moved them is unticked', () => {
    const filled: FilledInputsLog = new Map();
    const harder = withLoggedSetEdit(three(), 0, 0, { done: true, reps: 8, rpe: 10, rir: '0' }, [], 'kg', true, filled)!;
    expect(harder.exercises[0].sets[1].weightKg).toBeLessThan(60);
    const unticked = withLoggedSetEdit(harder, 0, 0, { done: false }, [], 'kg', true, filled)!;
    expect(unticked.exercises[0].sets.slice(1)).toMatchObject([
      { weightKg: 60, reps: 10, rir: '2' }, { weightKg: 60, reps: 10, rir: '2' }
    ]);
  });

  it('re-aims from the sets still logged when a later one is unticked', () => {
    const four = draftWith([0, 1, 2, 3].map(i => set(`s${i}`, i, 60, 10)));
    const filled: FilledInputsLog = new Map();
    const first = withLoggedSetEdit(four, 0, 0, { done: true, reps: 9, rpe: 8, rir: '2' }, [], 'kg', true, filled)!;
    const second = withLoggedSetEdit(first, 0, 1, { done: true, reps: 8, rpe: 10, rir: '0' }, [], 'kg', true, filled)!;
    const unticked = withLoggedSetEdit(second, 0, 1, { done: false }, [], 'kg', true, filled)!;
    // Only the first set's one-rep miss is left to follow.
    expect(unticked.exercises[0].sets.slice(2)).toMatchObject([
      { weightKg: 60, reps: 9, rir: '2' }, { weightKg: 60, reps: 9, rir: '2' }
    ]);
  });

  it('lowers the load for the next sets after a much harder set', () => {
    const sets = adjust(logged(three(), 0, { reps: 8, rpe: 10, rir: '0' }));
    expect(sets[1].weightKg).toBeLessThan(60);
    expect(sets[1].weightKg! % 2.5).toBeCloseTo(0, 5);
    expect(sets[2].weightKg).toBe(sets[1].weightKg);
    expect(sets[1].reps).toBeGreaterThanOrEqual(8);
    expect(sets[1].reps).toBeLessThanOrEqual(12);
  });

  it('raises the load after a set far easier than planned', () => {
    const sets = adjust(logged(three(), 0, { reps: 12, rpe: null, rir: '5+' }));
    expect(sets[1].weightKg).toBeGreaterThan(60);
    expect(sets[1].reps).toBeLessThanOrEqual(12);
  });

  it('keeps the load but changes reps and reserve when the range absorbs the difference', () => {
    const draft = draftWith([set('a', 0, 60, 8), set('b', 1, 60, 8)]);
    const sets = adjust(logged(draft, 0, { reps: 10, rpe: 8, rir: '2' }));
    expect(sets[1].weightKg).toBe(60);
    // Two reps better than planned: most of it carries, less the fatigue the first set costs the next.
    expect(sets[1].reps).toBe(9);
  });

  describe('fatigue from the set before', () => {
    // 80 kg x 8 planned at 1 RIR; the first set is logged at 2 RIR, a rep easier than planned.
    const planned = plan({ repMin: 6, repMax: 10, rir: '1' });
    const pair = () => draftWith([set('a', 0, 80, 8, { rpe: 9, rir: '1' }), set('b', 1, 80, 8, { rpe: 9, rir: '1' })], planned);

    it('does not promise a rep more on the next set after a set a rep easier than planned', () => {
      const sets = adjust(logged(pair(), 0, { reps: 8, rpe: 8, rir: '2' }));
      expect(sets[1]).toMatchObject({ weightKg: 80, reps: 8, rir: '1' });
    });

    it('still asks for more once a set was clearly easier than planned', () => {
      const sets = adjust(logged(pair(), 0, { reps: 8, rpe: 7, rir: '3' }));
      expect(sets[1]).toMatchObject({ weightKg: 80, reps: 9, rir: '1' });
    });

    it('carries a set that fell short in full', () => {
      const sets = adjust(logged(pair(), 0, { reps: 7, rpe: 9, rir: '1' }));
      expect(sets[1].reps).toBe(7);
    });
  });

  it('moves reps, never the load, on equipment set to progress through reps alone', () => {
    const sets = withLiveAdjustment(logged(three(), 0, { reps: 8, rpe: 10, rir: '0' }), 0, 0,
      { stepKg: 0, availableLoadsKg: null }, true, new Map()).exercises[0].sets;
    expect(sets[1].weightKg).toBe(60);
    expect(sets[1].reps).toBeLessThan(10);
  });

  it('does not steer by an AMRAP set, whose one-rep bound is only a placeholder', () => {
    const amrap = plan({ repMin: 1, repMax: 1, repsText: 'AMRAP', rir: null });
    const draft = draftWith([set('a', 0, 60, 12), set('b', 1, 60, 12)], amrap);
    const after = logged(draft, 0, { reps: 6, rpe: 10, rir: '0' });
    expect(withLiveAdjustment(after, 0, 0, grid, true, new Map())).toBe(after);
  });

  describe('a last set for as many reps as possible', () => {
    const amrap = plan({ repMin: null, repMax: null, repsText: 'AMRAP', rir: '0' });
    const row = (last: Partial<LoggedSet> = {}): Session => {
      const draft = draftWith([set('a', 0, 100, 8), set('b', 1, 100, 8), set('c', 2, 100, 8, { reps: null, rpe: 10, rir: '0', ...last })], plan({ repMin: 8, repMax: 10 }));
      draft.exercises[0].prescription[2] = amrap;
      return draft;
    };
    const hard = { reps: 6, rpe: 9, rir: '1' };

    it('moves with the straight sets and back again, with its reps and effort left alone', () => {
      const filled: FilledInputsLog = new Map();
      const after = withLiveAdjustment(logged(row(), 0, hard), 0, 0, grid, true, filled);
      expect(after.exercises[0].sets.slice(1).map(item => item.weightKg)).toEqual([92.5, 92.5]);
      expect(after.exercises[0].sets[2]).toMatchObject({ reps: null, rpe: 10, rir: '0' });

      const unticked = { ...after, exercises: after.exercises.map(exercise => ({
        ...exercise, sets: exercise.sets.map((item, i) => i === 0 ? { ...item, done: false } : item) })) };
      const back = withLiveAdjustment(unticked, 0, 0, grid, true, filled, new Map(), true);
      expect(back.exercises[0].sets.slice(1).map(item => item.weightKg)).toEqual([100, 100]);
    });

    it('keeps a load the lifter typed, and one the program started it at apart from the straight sets', () => {
      expect(adjust(logged(row({ weightKg: 80 }), 0, hard))[2].weightKg).toBe(80);
      expect(adjust(logged(row({ weightKg: 80, suggestion: suggestion(80, 8) }), 0, hard))[2].weightKg).toBe(80);
    });

    it('keeps a typed load even when it is the one the app would have filled', () => {
      const sets = withLiveAdjustment(logged(row(), 0, hard), 0, 0, grid, true, new Map(), new Map(), false,
        new Map([['c', new Set(['weightKg'] as const)]])).exercises[0].sets;
      expect(sets[2].weightKg).toBe(100);
    });
  });

  it('aims each set of a ramp, or one ahead in reps, from its own start', () => {
    const ramp = () => draftWith([set('a', 0, 60, 8), set('b', 1, 65, 8), set('c', 2, 70, 8)]);
    expect(adjust(logged(ramp(), 0, {})).map(item => item.weightKg)).toEqual([60, 65, 70]);
    const hard = adjust(logged(ramp(), 0, { reps: 6, rpe: 9, rir: '1' }));
    expect(hard[1].weightKg).toBeLessThan(65);
    expect(hard[2].weightKg).toBeLessThan(70);
    expect(hard[2].weightKg!).toBeGreaterThan(hard[1].weightKg!);

    const ahead = () => draftWith([set('a', 0, 50, 9), set('b', 1, 50, 12)]);
    expect(adjust(logged(ahead(), 0, {}))[1]).toMatchObject({ weightKg: 50, reps: 12 });
    expect(adjust(logged(ahead(), 0, { reps: 8 }))[1]).toMatchObject({ weightKg: 50, reps: 11 });
  });

  it('moves the load for an exact rep target', () => {
    const exact = plan({ repMin: 5, repMax: 5 });
    const draft = draftWith([set('a', 0, 100, 5), set('b', 1, 100, 5)], exact);
    const sets = adjust(logged(draft, 0, { reps: 3, rpe: 10, rir: '0' }));
    expect(sets[1].weightKg).toBeLessThan(100);
    expect(sets[1].reps).toBe(5);
  });

  it('never overwrites a value the lifter typed', () => {
    const draft = draftWith([set('a', 0, 60, 10), set('b', 1, 60, 10, { weightKg: 55 })]);
    expect(withLiveAdjustment(logged(draft, 0, { reps: 8, rpe: 10, rir: '0' }), 0, 0, grid, true, new Map()).exercises[0].sets[1].weightKg).toBe(55);
  });

  it('returns the sets to the program fill when a later set is back on plan', () => {
    const filled: FilledInputsLog = new Map();
    const hard = withLiveAdjustment(logged(three(), 0, { reps: 8, rpe: 10, rir: '0' }), 0, 0, grid, true, filled);
    expect(hard.exercises[0].sets[2].weightKg).toBeLessThan(60);
    const back = withLiveAdjustment(logged(hard, 1, { weightKg: 60, reps: 10, rpe: 8, rir: '2' }), 0, 1, grid, true, filled);
    expect(back.exercises[0].sets[2]).toMatchObject({ weightKg: 60, reps: 10, rir: '2' });
  });

  it('does not touch warm-ups, techniques, logged sets, or a first time with no history', () => {
    const technique = plan({ notes: 'Myo-reps' });
    const draft = draftWith([set('a', 0, 60, 10), set('b', 1, 60, 10, { done: true }), set('c', 2, 60, 10, { suggestion: null })]);
    draft.exercises[0].prescription[1] = technique;
    const result = adjust(logged(draft, 0, { reps: 8, rpe: 10, rir: '0' }));
    expect(result[1]).toEqual(draft.exercises[0].sets[1]);
    expect(result[2].weightKg).toBe(60);
  });

  it('adjusts a workout started before effort was prefilled', () => {
    const draft = draftWith([set('a', 0, 60, 10), set('b', 1, 60, 10, { rpe: null, rir: null })]);
    expect(adjust(logged(draft, 0, { reps: 8, rpe: 10, rir: '0' }))[1].weightKg).toBeLessThan(60);
  });

  it('adjusts load and reps without touching effort when reserve is not tracked', () => {
    const draft = draftWith([set('a', 0, 60, 10, { rpe: null, rir: null }), set('b', 1, 60, 10, { rpe: null, rir: null })]);
    const result = withLiveAdjustment(logged(draft, 0, { reps: 6 }), 0, 0, grid, false, new Map()).exercises[0].sets[1];
    expect(result.rir).toBeNull();
    expect(result.rpe).toBeNull();
    expect(result.weightKg).toBeLessThan(60);
  });

  describe('other exercise types', () => {
    const bodyweight = (name: string, sets: LoggedSet[], referenceKg: number | null = 80): Session => {
      const draft = draftWith(sets);
      draft.exercises[0] = { ...draft.exercises[0], name, loadModel: 'full_bodyweight' } as Session['exercises'][number];
      return { ...draft, bodyWeight: referenceKg === null ? null : { referenceKg } } as Session;
    };

    it('moves added load on a weighted movement through the bodyweight it is added to', () => {
      const draft = bodyweight('Weighted dip', [set('a', 0, 20, 10), set('b', 1, 20, 10)]);
      const next = adjust(logged(draft, 0, { reps: 7, rpe: 10, rir: '0' }))[1];
      expect(next.weightKg).toBeLessThan(20);
      expect(next.weightKg).toBeGreaterThanOrEqual(0);
      // Without the move the set would have been 5 reps, three under the range.
      expect(next.reps).toBeGreaterThan(5);
    });

    it('adds assistance, never less, when an assisted movement fades', () => {
      const draft = bodyweight('Assisted pull-up', [set('a', 0, 30, 10), set('b', 1, 30, 10)]);
      expect(adjust(logged(draft, 0, { reps: 6, rpe: 10, rir: '0' }))[1].weightKg).toBeGreaterThan(30);
    });

    it('changes reps only, never help, on an external assisted machine', () => {
      const draft = draftWith([set('a', 0, 40, 10), set('b', 1, 40, 10)]);
      draft.exercises[0] = { ...draft.exercises[0], name: 'Assisted Dip Machine', loadModel: 'external' };
      const withBw = { ...draft, bodyWeight: { referenceKg: 80 } } as Session;
      const harder = adjust(logged(withBw, 0, { reps: 6, rpe: 10, rir: '0' }))[1];
      expect(harder.weightKg).toBe(40);
      expect(harder.reps).toBeLessThan(10);
      const easier = adjust(logged(withBw, 0, { reps: 12, rpe: 6, rir: '4' }))[1];
      expect(easier.weightKg).toBe(40);
      expect(easier.reps).toBeGreaterThan(10);
    });

    it('moves reps alone when no bodyweight is known, or the movement has no load to set', () => {
      const unknown = bodyweight('Weighted dip', [set('a', 0, 20, 10), set('b', 1, 20, 10)], null);
      expect(adjust(logged(unknown, 0, { reps: 8, rpe: 10, rir: '0' }))[1]).toMatchObject({ weightKg: 20, reps: 6 });
      const plain = bodyweight('Pull-up', [set('a', 0, 0, 10), set('b', 1, 0, 10)]);
      expect(adjust(logged(plain, 0, { reps: 8, rpe: 10, rir: '0' }))[1]).toMatchObject({ weightKg: 0, reps: 6 });
    });

    it('leaves timed holds alone, which record no effort to read a fade from', () => {
      const draft = draftWith([set('a', 0, 20, 10), set('b', 1, 20, 10)]);
      draft.exercises[0] = { ...draft.exercises[0], trackingMode: 'duration' } as Session['exercises'][number];
      const after = logged(draft, 0, { reps: 6, rpe: 10, rir: '0' });
      expect(withLiveAdjustment(after, 0, 0, grid, true, new Map())).toBe(after);
    });
  });

  describe('technique sets', () => {
    const withPlans = (sets: LoggedSet[], plans: SetPrescription[]): Session => {
      const draft = draftWith(sets);
      draft.exercises[0] = { ...draft.exercises[0], prescription: plans };
      return draft;
    };

    it('learns only from logged sets of the same technique', () => {
      const myo = plan({ notes: 'Myo-reps' });
      const draft = withPlans([set('a', 0, 60, 10, { done: true }), set('b', 1, 60, 10), set('c', 2, 60, 10), set('d', 3, 60, 10)], [plan(), myo, myo, plan()]);
      const sets = adjust(logged(draft, 1, { reps: 8, rpe: 10, rir: '0' }), 1);
      expect(sets[2].weightKg! < 60 || sets[2].reps! < 10).toBe(true);
      // The straight set after it has its own logged straight set on plan, so it stays as planned.
      expect(sets[3]).toMatchObject({ weightKg: 60, reps: 10 });
    });

    it('follows the load of the straight set before it until one of its kind is logged', () => {
      const drop = plan({ notes: 'Drop set' });
      const draft = withPlans([set('a', 0, 60, 10), set('b', 1, 60, 10), set('c', 2, 60, 10)], [plan(), plan(), drop]);
      const sets = adjust(logged(draft, 0, { reps: 8, rpe: 10, rir: '0' }));
      expect(sets[1].weightKg).toBeLessThan(60);
      expect(sets[2]).toMatchObject({ weightKg: sets[1].weightKg, reps: 10 });
    });

    it('keeps pause and tempo sets on their own load while drop, myo-rep, and partial sets follow', () => {
      const hard = { reps: 8, rpe: 10, rir: '0' };
      const followNotes = ['Drop set', 'Myo-reps', 'Lengthened partials'];
      for (const note of followNotes) {
        const draft = withPlans([set('a', 0, 60, 10), set('b', 1, 60, 10), set('c', 2, 60, 10)], [plan(), plan(), plan({ notes: note })]);
        const sets = adjust(logged(draft, 0, hard));
        expect(sets[2].weightKg, note).toBe(sets[1].weightKg);
        expect(sets[2].weightKg, note).toBeLessThan(60);
      }
      for (const note of ['Pause set', 'Tempo set']) {
        const draft = withPlans([set('a', 0, 60, 10), set('b', 1, 60, 10), set('c', 2, 60, 10)], [plan(), plan(), plan({ notes: note })]);
        const sets = adjust(logged(draft, 0, hard));
        expect(sets[1].weightKg, note).toBeLessThan(60);
        expect(sets[2], note).toMatchObject({ weightKg: 60, reps: 10 });
      }
    });
  });

  describe('near the smallest load the equipment can be set to', () => {
    const smallest = () => draftWith([set('a', 0, 2.5, 10), set('b', 1, 2.5, 10)]);
    const missBadly = { reps: 1, rpe: 10, rir: '0' };

    it('never floors a step grid load to zero after a big miss', () => {
      const result = withLiveAdjustment(logged(smallest(), 0, missBadly), 0, 0, grid, true, new Map()).exercises[0].sets[1];
      expect(result.weightKg).toBe(2.5);
      // With nothing lighter to move to, the set keeps its effort and is honest about fewer reps.
      expect(result.reps).toBeGreaterThanOrEqual(1);
      expect(result.reps).toBeLessThan(8);
    });

    it('keeps a weight list load at its smallest entry after a big miss', () => {
      const listGrid: LoadGrid = { stepKg: 2.5, availableLoadsKg: [2.5, 5, 7.5] };
      const result = withLiveAdjustment(logged(smallest(), 0, missBadly), 0, 0, listGrid, true, new Map()).exercises[0].sets[1];
      expect(result.weightKg).toBe(2.5);
    });

    it('never rounds an exact-target load to zero', () => {
      const exact = plan({ repMin: 5, repMax: 5 });
      const draft = draftWith([set('a', 0, 1.25, 5), set('b', 1, 1.25, 5)], exact);
      const result = withLiveAdjustment(logged(draft, 0, { reps: 1, rpe: 10, rir: '0' }), 0, 0, grid, true, new Map()).exercises[0].sets[1];
      expect(result.weightKg).toBeGreaterThan(0);
      expect(Number.isFinite(result.reps)).toBe(true);
    });
  });
});

describe('sessions reported from the gym', () => {
  it('moves to a lighter load rather than asking a five-rep set for two reps', () => {
    // Pause bench, 5 reps at 2 RIR on 60 kg: 60 × 4 at 1 RIR, then the suggested 57.5 × 5 also at 1 RIR.
    const bench = draftWith([set('a', 0, 60, 5), set('b', 1, 60, 5), set('c', 2, 60, 5)], plan({ repMin: 5, repMax: 5 }));
    const filled: FilledInputsLog = new Map();
    const first = withLiveAdjustment(logged(bench, 0, { reps: 4, rpe: 9, rir: '1' }), 0, 0, grid, true, filled);
    expect(first.exercises[0].sets[1]).toMatchObject({ weightKg: 57.5, reps: 5, rir: '2' });
    const second = withLiveAdjustment(logged(first, 1, { weightKg: 57.5, reps: 5, rpe: 9, rir: '1' }), 0, 1, grid, true, filled);
    expect(second.exercises[0].sets[2]).toMatchObject({ weightKg: 55, reps: 5, rir: '2' });
  });

  it('raises the next sets after a first set far heavier than suggested', () => {
    // Leg curl, 6-8 reps at 2 RIR: 45 × 6 then 32.5 × 8 suggested; the first set went 60 × 6 at 2 RIR.
    const curl = draftWith([set('a', 0, 45, 6), set('b', 1, 32.5, 8), set('c', 2, 32.5, 8)], plan({ repMin: 6, repMax: 8 }));
    const sets = adjust(logged(curl, 0, { weightKg: 60, reps: 6, rpe: 8, rir: '2' }));
    for (const next of sets.slice(1)) {
      expect(next.weightKg).toBeGreaterThan(32.5);
      expect(next.reps).toBeGreaterThanOrEqual(6);
      expect(next.reps).toBeLessThanOrEqual(8);
      expect(next.rir).toBe('2');
    }
  });

  it('reaches past 8 grid steps instead of bouncing back with 5+ RIR after a much heavier set', () => {
    // Calf press, 12 reps at 2 RIR: 155 kg suggested on a 2.5 kg step; the lifter logged 200 kg × 12 at 2 RIR.
    const calf = draftWith(
      [set('a', 0, 155, 12), set('b', 1, 155, 12), set('c', 2, 155, 12)],
      plan({ repMin: 12, repMax: 12, rir: '2', targetRpe: null })
    );
    const sets = adjust(logged(calf, 0, { weightKg: 200, reps: 12, rpe: 8, rir: '2' }));
    for (const next of sets.slice(1)) {
      expect(next.weightKg).toBeGreaterThanOrEqual(195);
      expect(next.reps).toBe(12);
      expect(next.rir).toBe('2');
    }
  });
});

describe('targetReserve', () => {
  it.each([['3', null, 3], ['1-2', null, 1], ['1+', null, 1], ['5+', null, 5], [null, 8, 2], [null, null, 2]] as const)(
    'reads %s / RPE %s as %s', (rir, rpe, expected) => {
      expect(targetReserve(plan({ rir, targetRpe: rpe }))).toBe(expected);
    });
});

describe('external assisted machines', () => {
  const assistedDraft = (first: Partial<LoggedSet>): Session => {
    const draft = draftWith([set('a', 0, 40, 10), set('b', 1, 40, 10), set('c', 2, 40, 10)], plan({ repMin: 8, repMax: 12 }));
    draft.exercises[0] = { ...draft.exercises[0], name: 'Assisted Dip Machine', loadModel: 'external' };
    return logged(draft, 0, first);
  };

  it('ignores a logged set whose help differs from its planned help and still adjusts at the same help', () => {
    for (const different of [{ weightKg: 20, reps: 6, rpe: 8, rir: '2' }, { weightKg: 50, reps: 15, rpe: 8, rir: '2' }]) {
      const result = adjust(assistedDraft(different));
      expect(result[1], String(different.weightKg)).toMatchObject({ weightKg: 40, reps: 10, rir: '2' });
      expect(result[2], String(different.weightKg)).toMatchObject({ weightKg: 40, reps: 10, rir: '2' });
    }
    const sameHelp = adjust(assistedDraft({ weightKg: 40, reps: 6, rpe: 8, rir: '2' }));
    expect(sameHelp[1]).toMatchObject({ weightKg: 40, reps: 6, rir: '2' });
    expect(sameHelp[2]).toMatchObject({ weightKg: 40, reps: 6, rir: '2' });
  });
});
