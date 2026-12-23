import { describe, expect, it } from 'vitest';
import type { LoggedSet, SessionExercise } from '../types';
import { checkLivePr, formatExercisePr, prKindLabel, setEstimate } from './livePr';

describe('bodyweight strength eligibility', () => {
  it('requires a frozen total load even when added weight was entered', () => {
    const row = exercise([set({ weightKg: 50, systemLoadKg: null, reps: 8 })], 20, null, 'full_bodyweight');
    expect(setEstimate(row, row.sets[0])).toBeNull();
    expect(checkLivePr(row, 0)).toBeNull();
  });

  it.each(['reps_only', 'bodyweight_context_only'] as const)('never estimates strength for %s', model => {
    const row = exercise([set({ weightKg: 50, reps: 8 })], 20, null, model);
    expect(setEstimate(row, row.sets[0])).toBeNull();
    expect(checkLivePr(row, 0)).toBeNull();
  });
});

function set(patch: Partial<LoggedSet>): LoggedSet {
  return { id: crypto.randomUUID(), position: 0, weightKg: 60, reps: 5, rpe: 8, done: true, warmup: false, ...patch };
}

function exercise(
  sets: LoggedSet[],
  previousBestE1rmKg: number | null = null,
  previousRepBests: Record<string, number> | null = null,
  loadModel: SessionExercise['loadModel'] = 'external',
  previousRepRecords: SessionExercise['previousRepRecords'] = null
): SessionExercise {
  const resistanceMode = sets[0]?.resistanceMode ?? (loadModel === 'full_bodyweight' ? 'bodyweight'
    : loadModel === 'reps_only' || loadModel === 'bodyweight_context_only' ? 'reps_only' : 'external');
  return {
    id: 'e',
    exerciseId: 'bench',
    name: 'Bench',
    position: 0,
    note: '',
    prescription: [],
    sets,
    sequenceGroup: '',
    substitutions: [],
    progression: null,
    previousBestE1rmKg,
    previousRepRecords: previousRepRecords ?? (previousRepBests ? Object.entries(previousRepBests).map(([load, reps]) => ({
      loadModel: loadModel ?? 'external', resistanceMode,
      loadKg: load === 'reps_only' ? null : Number(load), reps
    })) : null),
    loadModel
  };
}

describe('live personal bests', () => {
  it('credits 5+ RIR at the 4 RIR floor and uses a numeric RIR without RPE', () => {
    // 100 kg x 1 with 5+ in reserve is at least 100 x 1 at 4 RIR (116.7 kg): a record over 90.
    const easy = exercise([set({ weightKg: 100, reps: 1, rir: '5+', rpe: null })], 90);
    expect(checkLivePr(easy, 0)?.e1rm).toBeCloseTo(116.67, 2);
    const atFour = exercise([set({ weightKg: 100, reps: 1, rir: '4', rpe: 6 })]);
    expect(setEstimate(easy, easy.sets[0])).toBeCloseTo(setEstimate(atFour, atFour.sets[0])!, 6);
    const rated = exercise([set({ rir: '2', rpe: null })]);
    expect(setEstimate(rated, rated.sets[0])).toBeCloseTo(74);
  });

  it.each([['3', 7, '2', 8], ['5+', null, '4', 6]] as const)(
    'gives the record to the first of two equal sets past the cap (%s RIR, then %s RIR)', (firstRir, firstRpe, secondRir, secondRpe) => {
      // 60 x 10 at 3 RIR is 13 effective reps: it earns the 12-rep floor (84 kg), the same as the
      // later set at 2 RIR, so the stronger first set is the record and the second is not.
      const row = exercise([
        set({ weightKg: 60, reps: 10, rir: firstRir, rpe: firstRpe }),
        set({ weightKg: 60, reps: 10, rir: secondRir, rpe: secondRpe, done: false })
      ], 80);
      expect(checkLivePr(row, 0)?.e1rm).toBeCloseTo(84, 6);
      const logged = { ...row, sets: row.sets.map(item => ({ ...item, done: true })) };
      expect(checkLivePr(logged, 1)).toBeNull();
    });

  it('reports a working set that beats previous e1RM', () => {
    // 65 x 5 @ 8 -> 65 * (1 + 7/30) = 80.17, above a previous best of 74.
    const pr = checkLivePr(exercise([set({ weightKg: 65 })], 74), 0);
    expect(pr).not.toBeNull();
    expect(pr?.kind).toBe('e1rm');
    expect(pr?.e1rm).toBeCloseTo(80.17, 2);
  });

  it('says nothing without finished history, for warm-ups, or for an equal estimate', () => {
    expect(checkLivePr(exercise([set({ weightKg: 65 })], null), 0)).toBeNull();
    expect(checkLivePr(exercise([set({ weightKg: 65, warmup: true })], 74), 0)).toBeNull();
    expect(checkLivePr(exercise([set({ weightKg: 60 })], 74), 0)).toBeNull();
  });

  it('reports separate rep PR at same load even when e1RM is not a PR', () => {
    // 60kg x 8 reps, previous rep best at 60kg was 6 reps. Previous e1RM is 100 (so 60x8 isn't e1RM PR)
    const ex = exercise([set({ weightKg: 60, reps: 8, rpe: 8 })], 100, { '60': 6 });
    const pr = checkLivePr(ex, 0);
    expect(pr).not.toBeNull();
    expect(pr?.kind).toBe('reps');
    expect(pr?.reps).toBe(8);
    expect(pr?.loadKg).toBe(60);
  });

  it('reports rep PR when reps exceed 12-effective-rep boundary (where e1RM is null)', () => {
    // 50kg x 12 @ RPE 8 -> effective reps = 14 > 12 -> e1RM is null
    // Previous rep best at 50kg was 10 reps
    const ex = exercise([set({ weightKg: 50, reps: 12, rpe: 8 })], 80, { '50': 10 });
    const pr = checkLivePr(ex, 0);
    expect(pr).not.toBeNull();
    expect(pr?.kind).toBe('reps');
    expect(pr?.reps).toBe(12);
  });

  it('counts a set past the effective-rep cap at the capped floor, once', () => {
    // 60 kg x 10 at 3 RIR is 13 effective reps: past the cap it used to estimate nothing, so
    // only the harder third set at 2 RIR popped a record. Both now floor at 60 x 1.4 = 84.
    const sets = [
      set({ position: 0, weightKg: 60, reps: 10, rpe: 7 }),
      set({ position: 1, weightKg: 60, reps: 10, rpe: 7, done: false }),
      set({ position: 2, weightKg: 60, reps: 10, rpe: 8, done: false })
    ];
    const ex = exercise(sets, 80, { '60': 10 });
    expect(checkLivePr(ex, 0)?.kind).toBe('e1rm');
    expect(checkLivePr(ex, 0)?.e1rm).toBeCloseTo(84, 6);
    sets[1].done = true;
    expect(checkLivePr(ex, 1)).toBeNull();
    sets[2].done = true;
    expect(checkLivePr(ex, 2)).toBeNull();
  });

  it('reports both e1RM and Rep PR when both bars are cleared', () => {
    // 70kg x 8 @ RPE 9 -> e1RM = 70 * (1 + 9/30) = 91. Prev e1RM = 85.
    // Previous rep best at 70kg was 6 reps.
    const ex = exercise([set({ weightKg: 70, reps: 8, rpe: 9 })], 85, { '70': 6 });
    const pr = checkLivePr(ex, 0);
    expect(pr).not.toBeNull();
    expect(pr?.kind).toBe('both');
    expect(pr?.reps).toBe(8);
    expect(pr?.e1rm).toBeCloseTo(91, 1);
  });

  it('counts sets already logged in another slot of the same exercise today', () => {
    // A heavier top set earlier in the session, then the same lift again later as a second row.
    const first = exercise([set({ weightKg: 70, reps: 8, rpe: 9 })], 80, { '65': 6 });
    const second = { ...exercise([set({ weightKg: 65, reps: 7, rpe: 9 })], 80, { '65': 6 }), id: 'e2' };
    expect(checkLivePr(second, 0)?.kind).toBe('both');
    expect(checkLivePr(second, 0, [first])?.kind).toBe('reps');
    // A rep best at the same load in the earlier row is the one to beat too.
    const earlierReps = exercise([set({ weightKg: 65, reps: 8, rpe: 10 })], 200, { '65': 6 });
    expect(checkLivePr(second, 0, [earlierReps])).toBeNull();
  });

  it('does not award rep PR on tie', () => {
    const ex = exercise([set({ weightKg: 60, reps: 8, rpe: 8 })], 100, { '60': 8 });
    const pr = checkLivePr(ex, 0);
    expect(pr).toBeNull();
  });

  it('supports full bodyweight exercises using systemLoadKg', () => {
    // Bodyweight exercise: systemLoadKg is 85kg
    const ex = exercise(
      [set({ weightKg: 0, systemLoadKg: 85, reps: 10, rpe: 8 })],
      null,
      { '85': 8 },
      'full_bodyweight'
    );
    const pr = checkLivePr(ex, 0);
    expect(pr).not.toBeNull();
    expect(pr?.kind).toBe('reps');
    expect(pr?.reps).toBe(10);
    expect(pr?.loadKg).toBe(85);
  });

  it('does not compare rep records across assistance and added-load conventions at the same system load', () => {
    const ex = exercise(
      [set({ weightKg: 15, systemLoadKg: 85, reps: 12, resistanceMode: 'added' })],
      null,
      null,
      'full_bodyweight',
      [{ loadModel: 'full_bodyweight', resistanceMode: 'assistance', loadKg: 85, reps: 8 }]
    );
    expect(checkLivePr(ex, 0)).toBeNull();
  });

  it('requires frozen system load for a full-bodyweight rep record', () => {
    const ex = exercise(
      [set({ weightKg: null, systemLoadKg: null, reps: 15, rpe: null, resistanceMode: 'bodyweight' })],
      null,
      null,
      'full_bodyweight',
      [{ loadModel: 'full_bodyweight', resistanceMode: 'bodyweight', loadKg: 85, reps: 12 }]
    );
    expect(checkLivePr(ex, 0)).toBeNull();
  });

  it('records 15 to 30 rep sets without requiring RPE or an e1RM estimate', () => {
    const ex = exercise(
      [set({ weightKg: 20, reps: 30, rpe: null })],
      null,
      null,
      'external',
      [{ loadModel: 'external', resistanceMode: 'external', loadKg: 20, reps: 29 }]
    );
    expect(checkLivePr(ex, 0)).toEqual({ kind: 'reps', e1rm: null, reps: 30, loadKg: 20, isRepsOnly: false });
  });

  it('does not use a different load model as a rep baseline', () => {
    const ex = exercise(
      [set({ weightKg: 85, reps: 12 })], null, null, 'external',
      [{ loadModel: 'full_bodyweight', resistanceMode: 'bodyweight', loadKg: 85, reps: 8 }]
    );
    expect(checkLivePr(ex, 0)).toBeNull();
  });

  it('supports reps_only exercises using reps_only loadKey', () => {
    const ex = exercise(
      [set({ weightKg: null, reps: 25, rpe: 8 })],
      null,
      { reps_only: 20 },
      'reps_only'
    );
    const pr = checkLivePr(ex, 0);
    expect(pr).not.toBeNull();
    expect(pr?.kind).toBe('reps');
    expect(pr?.reps).toBe(25);
    expect(pr?.isRepsOnly).toBe(true);
  });

  it('reports each improvement once intra-session', () => {
    // When set 0 is logged, set 1 is not yet done
    const ex1 = exercise([
      set({ weightKg: 70, reps: 8, done: true }),
      set({ weightKg: 70, reps: 8, done: false }),
      set({ weightKg: 70, reps: 9, done: false })
    ], 74, { '70': 6 });
    expect(checkLivePr(ex1, 0)).not.toBeNull();

    // When set 1 is logged, set 0 is already done with same reps/load -> not a new PR
    const ex2 = exercise([
      set({ weightKg: 70, reps: 8, done: true }),
      set({ weightKg: 70, reps: 8, done: true }),
      set({ weightKg: 70, reps: 9, done: false })
    ], 74, { '70': 6 });
    expect(checkLivePr(ex2, 1)).toBeNull();

    // When set 2 is logged, it beats set 0 and set 1 -> new PR
    const ex3 = exercise([
      set({ weightKg: 70, reps: 8, done: true }),
      set({ weightKg: 70, reps: 8, done: true }),
      set({ weightKg: 70, reps: 9, done: true })
    ], 74, { '70': 6 });
    expect(checkLivePr(ex3, 2)).not.toBeNull();
  });
});

describe('PR badge and tag formatting', () => {
  it('gives a rep best as its reps', () => {
    const ex: SessionExercise = {
      ...exercise([]),
      isPr: true,
      prKind: 'reps',
      prReps: 15
    };
    expect(formatExercisePr(ex, 'kg')).toBe('15 reps');
  });

  it('gives a strength best as its estimate', () => {
    const ex: SessionExercise = {
      ...exercise([]),
      isPr: true,
      prKind: 'e1rm',
      prE1rmKg: 100
    };
    expect(formatExercisePr(ex, 'kg')).toBe('100 kg est. 1RM');
  });

  it('rounds an estimated strength best to one decimal place in either unit', () => {
    // 40 kg × 8 at RPE 10 estimates 53.333… kg; the record shows the estimate, not its float noise.
    const ex: SessionExercise = { ...exercise([]), isPr: true, prKind: 'e1rm', prE1rmKg: 40 * (1 + 10 / 30) };
    expect(formatExercisePr(ex, 'kg')).toBe('53.3 kg est. 1RM');
    expect(formatExercisePr(ex, 'lb')).toBe('117.6 lb est. 1RM');
  });

  it('gives both figures when one exercise set both bests', () => {
    const ex: SessionExercise = {
      ...exercise([]),
      isPr: true,
      prKind: 'both',
      prE1rmKg: 100,
      prReps: 12
    };
    expect(formatExercisePr(ex, 'kg')).toBe('100 kg est. 1RM · 12 reps');
  });

  it('falls back to the kind of best when the record was saved without its figures', () => {
    expect(formatExercisePr({ ...exercise([]), isPr: true, prKind: 'both' }, 'kg')).toBe('Strength and rep best');
    expect(formatExercisePr({ ...exercise([]), isPr: true }, 'kg')).toBe('Personal best');
  });

  it('names the kind of best a set is', () => {
    expect(prKindLabel('reps')).toBe('Rep best');
    expect(prKindLabel('e1rm')).toBe('Strength best');
    expect(prKindLabel('both')).toBe('Strength and rep best');
    expect(prKindLabel(undefined)).toBe('Personal best');
  });
});

describe('technique sets and live records', () => {
  const plan = (notes: string | null) => ({
    repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 90, tempo: null, loadText: null, notes, repsText: null,
    restText: null, rir: null, warmup: false, repsSource: 'extracted' as const, rpeSource: 'extracted' as const, restSource: 'extracted' as const
  });

  it('never announces a record for partials, myo-reps or drop sets', () => {
    for (const notes of ['Lengthened partials', 'Myo-reps', 'Dropset', 'Partial reps']) {
      const ex = { ...exercise([set({ weightKg: 60, reps: 30, rpe: 10 })], 50, { '60': 10 }), prescription: [plan(notes)] };
      expect(checkLivePr(ex, 0)).toBeNull();
    }
  });

  it('keeps announcing records for straight and failure sets', () => {
    const ex = { ...exercise([set({ weightKg: 60, reps: 12, rpe: 10 })], null, { '60': 10 }), prescription: [plan('To failure / AMRAP')] };
    expect(checkLivePr(ex, 0)?.kind).toBe('reps');
  });

  it('does not let an earlier technique set hide a straight-set record', () => {
    const ex = {
      ...exercise([set({ position: 0, weightKg: 60, reps: 30, rpe: 10 }), set({ position: 1, weightKg: 60, reps: 12, rpe: 10 })], null, { '60': 10 }),
      prescription: [plan('Myo-reps'), plan(null)]
    };
    expect(checkLivePr(ex, 1)?.kind).toBe('reps');
  });
});

describe('one weight stored two ways', () => {
  // 225 lb as the web once stored it (rounded to a gram) and as it is stored unrounded.
  const roundedKg = 102.058;
  const exactKg = 225 / 2.2046226218;
  const records = (...reps: [number, number][]) => reps.map(([loadKg, count]) => ({
    loadModel: 'external' as const, resistanceMode: 'external' as const, loadKg, reps: count
  }));

  it('compares reps with the record at the same physical weight', () => {
    expect(checkLivePr(exercise([set({ weightKg: exactKg, reps: 11, rpe: null })], null, null, 'external', records([roundedKg, 10])), 0)?.kind).toBe('reps');
    expect(checkLivePr(exercise([set({ weightKg: exactKg, reps: 10, rpe: null })], null, null, 'external', records([roundedKg, 10])), 0)).toBeNull();
  });

  it('reads the higher of two stored records for one weight', () => {
    const row = exercise([set({ weightKg: exactKg, reps: 11, rpe: null })], null, null, 'external', records([Number(exactKg.toFixed(4)), 8], [roundedKg, 12]));
    expect(checkLivePr(row, 0)).toBeNull();
  });

  it('counts an earlier set today at the same weight, however it was stored', () => {
    const row = exercise([set({ weightKg: roundedKg, reps: 12, rpe: null }), set({ weightKg: exactKg, reps: 11, rpe: null })],
      null, null, 'external', records([roundedKg, 10]));
    expect(checkLivePr(row, 1)).toBeNull();
  });
});
