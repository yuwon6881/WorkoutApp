import { describe, expect, it } from 'vitest';
import type { SessionExercise, SetPrescription } from '../types';
import { exerciseRestSeconds, findNextStep, isWarmupStep, restAppliesAfter, restSecondsAfter, withExerciseRestSeconds, withRestOf, type WorkoutStep } from './restRules';

function makeExercise(id: string, name: string, sequenceGroup = '', setsCount = 3, options?: { warmupFirst?: boolean; dropsetLast?: boolean; myorepsLast?: boolean }): SessionExercise {
  const prescription: SetPrescription[] = Array.from({ length: setsCount }, (_, i) => {
    const isWarmup = Boolean(options?.warmupFirst && i === 0);
    let notes: string | null = null;
    if (options?.dropsetLast && i === setsCount - 1) notes = 'Dropset';
    if (options?.myorepsLast && i === setsCount - 1) notes = 'Myo-reps';
    return {
      repMin: 8,
      repMax: 10,
      targetRpe: isWarmup ? null : 8,
      restSeconds: 90,
      tempo: null,
      loadText: null,
      notes,
      repsText: null,
      restText: null,
      rir: null,
      warmup: isWarmup,
      repsSource: 'userEdited',
      rpeSource: 'userEdited',
      restSource: 'userEdited'
    };
  });

  return {
    id,
    exerciseId: id,
    name,
    position: 0,
    note: '',
    sequenceGroup,
    substitutions: [],
    progression: null,
    prescription,
    sets: prescription.map((p, i) => ({
      id: `${id}-set-${i}`,
      position: i,
      weightKg: 60,
      reps: 8,
      rpe: 8,
      done: false,
      warmup: p.warmup
    }))
  };
}

it('uses an explicit rest choice even when that choice is the midpoint of an imported range', () => {
  const exercise = makeExercise('ex1', 'Bench Press');
  exercise.prescription[0].restText = '60–120 sec';
  expect(restSecondsAfter(exercise, 0, 60, 'maximal')).toBe(120);
  const edited = withExerciseRestSeconds(exercise, 90);
  expect(restSecondsAfter(edited, 0, 60, 'maximal')).toBe(90);
  expect(restSecondsAfter(edited, 0, 60, 'minimal')).toBe(90);
  expect(restSecondsAfter(withExerciseRestSeconds(edited, 0), 0, 60)).toBe(0);
});

describe('restAppliesAfter', () => {
  it('rests after the last warm-up before a working set', () => {
    const ex = makeExercise('ex1', 'Bench Press', '', 2, { warmupFirst: true });
    expect(restAppliesAfter(
      { exercise: ex, setIndex: 0, set: ex.sets[0], prescription: ex.prescription[0] },
      { exercise: ex, setIndex: 1, set: ex.sets[1], prescription: ex.prescription[1] }
    )).toBe(true);
  });

  it('does not rest after myo-reps when they are the final remaining set of the workout', () => {
    const ex = makeExercise('ex1', 'Curl', '', 2, { myorepsLast: true });
    expect(restAppliesAfter({ exercise: ex, setIndex: 1, set: ex.sets[1], prescription: ex.prescription[1] }, null)).toBe(false);
  });

  it('does not rest after the final remaining set of the workout', () => {
    const ex = makeExercise('ex1', 'Bench Press');
    const current: WorkoutStep = { exercise: ex, setIndex: 2, set: ex.sets[2], prescription: ex.prescription[2] };
    expect(restAppliesAfter(current, null)).toBe(false);
    expect(restAppliesAfter(current, undefined)).toBe(false);
  });

  it('rests after the last set so far of an empty workout, whose sets are added by hand', () => {
    const ex = makeExercise('ex1', 'Bench Press');
    const current: WorkoutStep = { exercise: ex, setIndex: 2, set: ex.sets[2], prescription: ex.prescription[2] };
    expect(restAppliesAfter(current, null, true)).toBe(true);
  });

  it('returns true between normal working sets of the same exercise', () => {
    const ex = makeExercise('ex1', 'Bench Press');
    const current: WorkoutStep = { exercise: ex, setIndex: 0, set: ex.sets[0], prescription: ex.prescription[0] };
    const next: WorkoutStep = { exercise: ex, setIndex: 1, set: ex.sets[1], prescription: ex.prescription[1] };
    expect(restAppliesAfter(current, next)).toBe(true);
  });

  it('returns false when next step is a warmup set', () => {
    const ex = makeExercise('ex1', 'Bench Press', '', 3, { warmupFirst: true });
    const current: WorkoutStep = { exercise: ex, setIndex: 0, set: ex.sets[0], prescription: ex.prescription[0] };
    // If next is warmup:
    const warmupNext: WorkoutStep = {
      exercise: ex,
      setIndex: 0,
      set: ex.sets[0],
      prescription: { ...ex.prescription[0], warmup: true }
    };
    expect(restAppliesAfter(current, warmupNext)).toBe(false);
  });

  it('rests before a drop set', () => {
    const ex = makeExercise('ex1', 'Cable Row', '', 2, { dropsetLast: true });
    const current: WorkoutStep = { exercise: ex, setIndex: 0, set: ex.sets[0], prescription: ex.prescription[0] };
    const next: WorkoutStep = { exercise: ex, setIndex: 1, set: ex.sets[1], prescription: ex.prescription[1] };
    expect(restAppliesAfter(current, next)).toBe(true);
  });

  it('rests before myo-reps', () => {
    const ex = makeExercise('ex1', 'Bicep Curl', '', 2, { myorepsLast: true });
    const current: WorkoutStep = { exercise: ex, setIndex: 0, set: ex.sets[0], prescription: ex.prescription[0] };
    const next: WorkoutStep = { exercise: ex, setIndex: 1, set: ex.sets[1], prescription: ex.prescription[1] };
    expect(restAppliesAfter(current, next)).toBe(true);
  });

  it('returns false when transitioning from superset partner A to partner B', () => {
    const exA = { ...makeExercise('exA', 'Bench Press', 'A1'), position: 0 };
    const exB = { ...makeExercise('exB', 'Dumbbell Row', 'A2'), position: 1 };
    const current: WorkoutStep = { exercise: exA, setIndex: 0, set: exA.sets[0], prescription: exA.prescription[0] };
    const next: WorkoutStep = { exercise: exB, setIndex: 0, set: exB.sets[0], prescription: exB.prescription[0] };
    expect(restAppliesAfter(current, next)).toBe(false);
  });

  it('returns true when transitioning from superset partner B back to partner A for the next round', () => {
    const exA = { ...makeExercise('exA', 'Bench Press', 'A1'), position: 0 };
    const exB = { ...makeExercise('exB', 'Dumbbell Row', 'A2'), position: 1 };
    const current: WorkoutStep = { exercise: exB, setIndex: 0, set: exB.sets[0], prescription: exB.prescription[0] };
    const next: WorkoutStep = { exercise: exA, setIndex: 1, set: exA.sets[1], prescription: exA.prescription[1] };
    expect(restAppliesAfter(current, next)).toBe(true);
  });

  it('returns true when transitioning from superset partner B to an unpaired exercise C', () => {
    const exB = { ...makeExercise('exB', 'Dumbbell Row', 'A2'), position: 1 };
    const exC = { ...makeExercise('exC', 'Lateral Raise', ''), position: 2 };
    const current: WorkoutStep = { exercise: exB, setIndex: 2, set: exB.sets[2], prescription: exB.prescription[2] };
    const next: WorkoutStep = { exercise: exC, setIndex: 0, set: exC.sets[0], prescription: exC.prescription[0] };
    expect(restAppliesAfter(current, next)).toBe(true);
  });
});

describe('findNextStep', () => {
  it('returns to an unfinished partner after sets were removed or logged out of order', () => {
    const a = makeExercise('a', 'Curl', 'A1', 1);
    const b = makeExercise('b', 'Pushdown', 'A2', 2);
    const step = findNextStep([a, b], 1, 1);
    expect(step?.exercise.id).toBe('a');
    expect(step?.setIndex).toBe(0);
  });

  it('keeps a later partner in the current round when the middle partner is finished', () => {
    const a = makeExercise('a', 'Curl', 'A1', 2);
    const b = makeExercise('b', 'Pushdown', 'A2', 1);
    const c = makeExercise('c', 'Row', 'A3', 2);
    b.sets[0].done = true;
    expect(findNextStep([a, b, c], 0, 0)?.set?.id).toBe('c-set-0');
  });

  it('wraps to the next unfinished partner when the first partner is finished', () => {
    const a = makeExercise('a', 'Curl', 'A1', 1);
    const b = makeExercise('b', 'Pushdown', 'A2', 2);
    const c = makeExercise('c', 'Row', 'A3', 1);
    a.sets[0].done = b.sets[0].done = true;
    expect(findNextStep([a, b, c], 2, 0)?.set?.id).toBe('b-set-1');
  });

  it('finds next uncompleted set in same exercise for straight sets', () => {
    const ex = makeExercise('ex1', 'Bench Press', '', 3);
    const step = findNextStep([ex], 0, 0);
    expect(step).not.toBeNull();
    expect(step?.exercise.id).toBe('ex1');
    expect(step?.setIndex).toBe(1);
  });

  it('finds first uncompleted set in next exercise when current exercise is finished', () => {
    const ex1 = makeExercise('ex1', 'Bench Press', '', 2);
    ex1.sets[1].done = true;
    const ex2 = makeExercise('ex2', 'Squat', '', 2);
    const step = findNextStep([ex1, ex2], 0, 0);
    expect(step).not.toBeNull();
    expect(step?.exercise.id).toBe('ex2');
    expect(step?.setIndex).toBe(0);
  });

  it('rotates to superset partner in the same round', () => {
    const exA = { ...makeExercise('exA', 'Bench Press', 'A1', 2), position: 0 };
    const exB = { ...makeExercise('exB', 'Dumbbell Row', 'A2', 2), position: 1 };
    const step = findNextStep([exA, exB], 0, 0);
    expect(step).not.toBeNull();
    expect(step?.exercise.id).toBe('exB');
    expect(step?.setIndex).toBe(0);
  });

  it('cycles from last superset partner to first partner for next round', () => {
    const exA = { ...makeExercise('exA', 'Bench Press', 'A1', 2), position: 0 };
    const exB = { ...makeExercise('exB', 'Dumbbell Row', 'A2', 2), position: 1 };
    exA.sets[0].done = true;
    const step = findNextStep([exA, exB], 1, 0);
    expect(step).not.toBeNull();
    expect(step?.exercise.id).toBe('exA');
    expect(step?.setIndex).toBe(1);
  });

  it('returns null when all sets across all exercises are complete', () => {
    const ex = makeExercise('ex1', 'Bench Press', '', 2);
    ex.sets[1].done = true;
    const step = findNextStep([ex], 0, 1);
    expect(step).toBeNull();
  });
});

describe('rest length', () => {
  // A template built with a per-set rest and no exercise-level rest timer once started a
  // 1:30 rest after a set its plan gave 150 seconds.
  it('uses the rest the plan gives the logged set when the exercise has no rest timer', () => {
    const ex = makeExercise('bench', 'Bench');
    ex.prescription = ex.prescription.map(p => ({ ...p, restSeconds: 150 }));
    expect(restSecondsAfter(ex, 1, 90)).toBe(150);
  });

  it('lets the exercise rest timer win over the set prescription', () => {
    const ex = { ...makeExercise('bench', 'Bench'), restSeconds: 120 };
    expect(restSecondsAfter(ex, 1, 90)).toBe(120);
  });

  it('falls back to the account default when neither says', () => {
    const ex = makeExercise('bench', 'Bench');
    ex.prescription = ex.prescription.map(p => ({ ...p, restSeconds: null }));
    expect(restSecondsAfter(ex, 0, 75)).toBe(75);
    expect(restSecondsAfter(ex, 9, 75)).toBe(75);
  });

  it('rests after a warm-up for the time its own prescription gives', () => {
    const ex = makeExercise('bench', 'Bench', '', 3, { warmupFirst: true });
    ex.prescription[0] = { ...ex.prescription[0], restSeconds: 60 };
    ex.prescription[1] = { ...ex.prescription[1], restSeconds: 180 };
    expect(restSecondsAfter(ex, 0, 90)).toBe(60);
    expect(restSecondsAfter(ex, 1, 90)).toBe(180);
  });

  it('shows the rest of the first working set rather than a leading warm-up', () => {
    const ex = makeExercise('bench', 'Bench', '', 3, { warmupFirst: true });
    ex.prescription[0] = { ...ex.prescription[0], restSeconds: 60 };
    ex.prescription[1] = { ...ex.prescription[1], restSeconds: 180 };
    expect(exerciseRestSeconds(ex, 90)).toBe(180);
    expect(exerciseRestSeconds({ ...ex, restSeconds: 45 }, 90)).toBe(45);
    expect(exerciseRestSeconds({ ...ex, prescription: [] }, 90)).toBe(90);
  });

  describe('rest mode (minimal / balanced / maximal)', () => {
    it('picks minimal and maximal bounds when range exists', () => {
      const ex = makeExercise('bench', 'Bench');
      ex.prescription = ex.prescription.map(p => ({ ...p, restText: '2-3 min', restSeconds: 150 }));
      expect(restSecondsAfter(ex, 0, 90, 'minimal')).toBe(120);
      expect(restSecondsAfter(ex, 0, 90, 'maximal')).toBe(180);
      expect(exerciseRestSeconds(ex, 90, 'minimal')).toBe(120);
      expect(exerciseRestSeconds(ex, 90, 'maximal')).toBe(180);
    });

    it('keeps balanced mode results identical to default behavior', () => {
      const ex = makeExercise('bench', 'Bench');
      ex.prescription = ex.prescription.map(p => ({ ...p, restText: '2-3 min', restSeconds: 150 }));
      expect(restSecondsAfter(ex, 0, 90, 'balanced')).toBe(150);
      expect(restSecondsAfter(ex, 0, 90)).toBe(150);
      expect(exerciseRestSeconds(ex, 90, 'balanced')).toBe(150);
      expect(exerciseRestSeconds(ex, 90)).toBe(150);
    });

    it('leaves rest unchanged when there is no rest range', () => {
      const ex = makeExercise('bench', 'Bench');
      ex.prescription = ex.prescription.map(p => ({ ...p, restText: null, restSeconds: 100 }));
      expect(restSecondsAfter(ex, 0, 90, 'minimal')).toBe(100);
      expect(restSecondsAfter(ex, 0, 90, 'maximal')).toBe(100);
      expect(exerciseRestSeconds(ex, 90, 'minimal')).toBe(100);
      expect(exerciseRestSeconds(ex, 90, 'maximal')).toBe(100);
    });

    it('lets user-overridden exercise rest win over range bounds', () => {
      const ex = { ...makeExercise('bench', 'Bench'), restSeconds: 45 };
      ex.prescription = ex.prescription.map(p => ({ ...p, restText: '2-3 min', restSeconds: 150 }));
      expect(restSecondsAfter(ex, 0, 90, 'minimal')).toBe(45);
      expect(restSecondsAfter(ex, 0, 90, 'maximal')).toBe(45);
      expect(exerciseRestSeconds(ex, 90, 'minimal')).toBe(45);
      expect(exerciseRestSeconds(ex, 90, 'maximal')).toBe(45);
    });

    it('keeps an explicit fixed rest even when another set has a range', () => {
      const ex = makeExercise('bench', 'Bench');
      ex.prescription[0] = { ...ex.prescription[0], restText: '2-3 min', restSeconds: 150 };
      ex.prescription[1] = { ...ex.prescription[1], restText: null, restSeconds: 45 };
      expect(restSecondsAfter(ex, 1, 90, 'minimal')).toBe(45);
      expect(restSecondsAfter(ex, 1, 90, 'maximal')).toBe(45);
    });

    it('uses warmup own plan range or falls back to first working set', () => {
      const ex = makeExercise('bench', 'Bench', '', 3, { warmupFirst: true });
      // Warm-up with its own range:
      ex.prescription[0] = { ...ex.prescription[0], restText: '60-90s', restSeconds: 75 };
      ex.prescription[1] = { ...ex.prescription[1], restText: '2-3 min', restSeconds: 150 };
      expect(restSecondsAfter(ex, 0, 90, 'minimal')).toBe(60);
      expect(restSecondsAfter(ex, 0, 90, 'maximal')).toBe(90);

      // Warm-up without its own range falls back to first working set:
      ex.prescription[0] = { ...ex.prescription[0], restText: null, restSeconds: null };
      expect(restSecondsAfter(ex, 0, 90, 'minimal')).toBe(120);
      expect(restSecondsAfter(ex, 0, 90, 'maximal')).toBe(180);
    });
  });
});

describe('isWarmupStep', () => {
  // Logging a warm-up never starts, replaces or ends a rest, so a countdown already running stays.
  it('names a warm-up from its set, or its plan when the set carries no flag', () => {
    const ex = makeExercise('ex1', 'Bench Press', '', 3, { warmupFirst: true });
    expect(isWarmupStep({ exercise: ex, setIndex: 0, set: ex.sets[0], prescription: ex.prescription[0] })).toBe(true);
    expect(isWarmupStep({ exercise: ex, setIndex: 1, set: ex.sets[1], prescription: ex.prescription[1] })).toBe(false);
    expect(isWarmupStep({ exercise: ex, setIndex: 0, set: null, prescription: ex.prescription[0] })).toBe(true);
  });
});

describe('superset rounds by working-set number', () => {
  const withWarmups = (id: string, sequenceGroup: string, position: number, warmups: number, working: number): SessionExercise => {
    const flags = [...Array.from({ length: warmups }, () => true), ...Array.from({ length: working }, () => false)];
    const prescription: SetPrescription[] = flags.map(warmup => ({
      repMin: warmup ? 5 : 8, repMax: warmup ? 5 : 10, targetRpe: warmup ? null : 8, restSeconds: 90,
      tempo: null, loadText: null, notes: null, repsText: null, restText: null, rir: null, warmup,
      repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted'
    }));
    return {
      id, exerciseId: id, name: id, position, note: '', sequenceGroup, substitutions: [], progression: null,
      prescription,
      sets: flags.map((warmup, i) => {
        const idx = warmup ? i + 1 : i - warmups + 1;
        return { id: `${id}:${warmup ? 'W' : ''}${idx}`, position: i, weightKg: 60, reps: 8, rpe: 8, done: false, warmup };
      })
    };
  };

  function walk(exercises: SessionExercise[], startEi: number, startSi: number): string[] {
    const out: string[] = [];
    let ei = startEi;
    let si = startSi;
    for (let guard = 0; guard < 40; guard++) {
      const ex = exercises[ei];
      const set = ex.sets[si];
      set.done = true;
      out.push(set.id);
      const next = findNextStep(exercises, ei, si);
      if (!next) break;
      const currentStep: WorkoutStep = { exercise: ex, setIndex: si, set, prescription: ex.prescription[si] };
      if (restAppliesAfter(currentStep, next)) out.push('rest');
      ei = exercises.findIndex(item => item.id === next.exercise.id);
      si = next.setIndex;
    }
    return out;
  }

  it('finishes A warm-ups, rests, then pairs working rounds A1/B1, A2/B2, A3/B3', () => {
    const a = withWarmups('A', 'A1', 0, 2, 3);
    const b = withWarmups('B', 'A2', 1, 0, 3);
    expect(walk([a, b], 0, 0)).toEqual([
      'A:W1', 'A:W2', 'rest', 'A:1', 'B:1', 'rest', 'A:2', 'B:2', 'rest', 'A:3', 'B:3'
    ]);
  });

  it('runs equal warm-ups together before round 1 of working sets', () => {
    const a = withWarmups('A', 'A1', 0, 2, 2);
    const b = withWarmups('B', 'A2', 1, 2, 2);
    expect(walk([a, b], 0, 0)).toEqual([
      'A:W1', 'A:W2', 'B:W1', 'B:W2', 'rest', 'A:1', 'B:1', 'rest', 'A:2', 'B:2'
    ]);
  });

  it('handles uneven working-set counts', () => {
    const a = withWarmups('A', 'A1', 0, 1, 4);
    const b = withWarmups('B', 'A2', 1, 0, 2);
    expect(walk([a, b], 0, 0)).toEqual([
      'A:W1', 'rest', 'A:1', 'B:1', 'rest', 'A:2', 'B:2', 'rest', 'A:3', 'rest', 'A:4'
    ]);
  });

  it('handles three partners with warm-ups and uneven sets', () => {
    const a = withWarmups('A', 'A1', 0, 2, 2);
    const b = withWarmups('B', 'A2', 1, 1, 3);
    const c = withWarmups('C', 'A3', 2, 0, 2);
    expect(walk([a, b, c], 0, 0)).toEqual([
      'A:W1', 'A:W2', 'B:W1', 'rest', 'A:1', 'B:1', 'C:1', 'rest', 'A:2', 'B:2', 'C:2', 'rest', 'B:3'
    ]);
  });

  it('never points past an earlier unlogged set in a partner exercise', () => {
    const a = withWarmups('A', 'A1', 0, 0, 2);
    const b = withWarmups('B', 'A2', 1, 1, 2);
    a.sets[0].done = true;
    const next = findNextStep([a, b], 0, 0);
    expect(next?.set?.id).toBe('B:W1');
    expect(restAppliesAfter(
      { exercise: a, setIndex: 0, set: a.sets[0], prescription: a.prescription[0] },
      next
    )).toBe(true);
  });
});

describe('withRestOf', () => {
  it('leaves nothing edited when a rest is changed and put back', () => {
    const planned = makeExercise('bench', 'Bench Press');
    planned.prescription = planned.prescription.map(set => ({ ...set, restSeconds: 150, restText: '2-3 min', restSource: 'document' as SetPrescription['restSource'] }));
    const tried = { ...withExerciseRestSeconds(planned, 165), note: 'typed meanwhile' };
    expect(tried.prescription[0].restText).toBeNull();
    expect(withRestOf(tried, planned)).toEqual({ ...planned, note: 'typed meanwhile' });
  });
});
