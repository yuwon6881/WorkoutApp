import { describe, expect, it } from 'vitest';
import type { LoggedSet, Session, SessionExercise } from '../types';
import { activeIndexForNext, addedSessionExercise, blankPrescription, earlierPendingSet, setOrderProblem, effortPatch, effortValue, exerciseListChanged, nextPendingSet, setNumberLabel, indexAfterRemoval, isUnplannedWorkout, withAdjustedDuration, withExerciseMoved, withExerciseRemoved, withExerciseUnlinked, withExercisesPaired, withSetAdded, withSetRemoved, withServerFlags, withSetRestored, workoutEventIso } from './workoutDraft';
import { exerciseRestSeconds, restSecondsAfter, withExerciseRestSeconds } from './restRules';

describe('isUnplannedWorkout', () => {
  it('reads the server flag, so a planned workout that lost its plan links stays planned', () => {
    expect(isUnplannedWorkout({ templateId: null, programId: null, manual: false })).toBe(false);
    expect(isUnplannedWorkout({ templateId: null, programId: null, manual: true })).toBe(true);
  });

  it('falls back to the plan links for copies saved before the flag', () => {
    expect(isUnplannedWorkout({ templateId: null, programId: null })).toBe(true);
    expect(isUnplannedWorkout({ templateId: 'template', programId: null })).toBe(false);
  });
});

function loggedSet(id: string, patch: Partial<LoggedSet> = {}): LoggedSet {
  return { id, position: 0, weightKg: 60, reps: 8, rpe: null, done: false, warmup: false, resistanceMode: 'external', ...patch };
}

function exercise(id: string, sets: LoggedSet[]): SessionExercise {
  return {
    id, exerciseId: `catalog-${id}`, name: `Exercise ${id}`, position: 0, note: '',
    prescription: sets.map(() => blankPrescription()), sets, sequenceGroup: '', substitutions: [], progression: null
  };
}

const session: Session = {
  id: 'workout-1', templateId: 'template-1', programId: null, name: 'Workout', note: '', active: true,
  startedAt: '2026-09-26T08:00:00.000Z', finishedAt: null, revision: 3, volumeKg: null, completedSets: 0, warmupSets: 0,
  exercises: [exercise('a', [loggedSet('a1', { done: true }), loggedSet('a2'), loggedSet('a3')]), exercise('b', [loggedSet('b1')])]
};

describe('exercise-list changes', () => {
  it('treats adding or removing a set as an offline-safe change', () => {
    expect(exerciseListChanged(session, withSetAdded(session, 0))).toBe(false);
    expect(exerciseListChanged(session, withSetRemoved(session, 0, 1)!.next)).toBe(false);
  });

  it('still reports adding, removing, or replacing an exercise', () => {
    expect(exerciseListChanged(session, { ...session, exercises: session.exercises.slice(0, 1) })).toBe(true);
    const replaced = { ...session.exercises[1], exerciseId: 'catalog-other', name: 'Other' };
    expect(exerciseListChanged(session, { ...session, exercises: [session.exercises[0], replaced] })).toBe(true);
  });
});

describe('set removal and undo', () => {
  it('restores the same set, identity and logged values, at its original position', () => {
    const removal = withSetRemoved(session, 0, 0)!;
    expect(removal.next.exercises[0].sets.map(set => set.id)).toEqual(['a2', 'a3']);
    expect(removal.next.exercises[0].prescription).toHaveLength(2);

    const restored = withSetRestored(removal.next, removal.removed)!;
    expect(restored.exercises[0].sets.map(set => set.id)).toEqual(['a1', 'a2', 'a3']);
    expect(restored.exercises[0].sets[0]).toEqual(session.exercises[0].sets[0]);
    expect(restored.exercises[0].prescription).toHaveLength(3);
  });

  it('never removes the only set of an exercise', () => {
    expect(withSetRemoved(session, 1, 0)).toBeNull();
  });

  it('does not restore twice or into an exercise that is gone', () => {
    const removal = withSetRemoved(session, 0, 2)!;
    const restored = withSetRestored(removal.next, removal.removed)!;
    expect(withSetRestored(restored, removal.removed)).toBeNull();
    expect(withSetRestored({ ...removal.next, exercises: [removal.next.exercises[1]] }, removal.removed)).toBeNull();
  });

  it('renumbers set positions after removal and undo', () => {
    const ordered = exercise('pos', [
      loggedSet('p0', { position: 0, warmup: true }),
      loggedSet('p1', { position: 1 }),
      loggedSet('p2', { position: 2 })
    ]);
    const draft = { ...session, exercises: [ordered] };
    const removal = withSetRemoved(draft, 0, 0)!;
    expect(removal.next.exercises[0].sets.map(set => set.position)).toEqual([0, 1]);
    const restored = withSetRestored(removal.next, removal.removed)!;
    expect(restored.exercises[0].sets.map(set => set.position)).toEqual([0, 1, 2]);
  });

  it('puts a restored unlogged working set after the last logged set when its place is before one', () => {
    const row = exercise('order', [
      loggedSet('s0', { position: 0, done: false }),
      loggedSet('s1', { position: 1, done: false }),
      loggedSet('s2', { position: 2, done: false })
    ]);
    const draft = { ...session, exercises: [row] };
    const removal = withSetRemoved(draft, 0, 0)!;
    const withLaterLogged: Session = {
      ...removal.next,
      exercises: [{ ...removal.next.exercises[0], sets: removal.next.exercises[0].sets.map((s, i) => i === 0 ? { ...s, done: true } : s) }]
    };
    const restored = withSetRestored(withLaterLogged, removal.removed)!;
    expect(restored.exercises[0].sets.map(s => s.id)).toEqual(['s1', 's0', 's2']);
    expect(restored.exercises[0].sets.map(s => s.position)).toEqual([0, 1, 2]);
  });

  it('does not restore an unlogged warm-up once a later set is logged, but restores it when none is', () => {
    const row = exercise('warm-order', [
      loggedSet('w0', { position: 0, warmup: true, done: false }),
      loggedSet('s1', { position: 1, done: false })
    ]);
    row.prescription[0] = { ...blankPrescription(), warmup: true };
    const draft = { ...session, exercises: [row] };
    const removal = withSetRemoved(draft, 0, 0)!;
    expect(withSetRestored(removal.next, removal.removed)?.exercises[0].sets.map(s => s.id)).toEqual(['w0', 's1']);

    const afterLogging: Session = {
      ...removal.next,
      exercises: [{ ...removal.next.exercises[0], sets: [{ ...removal.next.exercises[0].sets[0], done: true }] }]
    };
    expect(withSetRestored(afterLogging, removal.removed)).toBeNull();
  });

  it('restores a logged set to its original place even when later sets are logged', () => {
    const row = exercise('logged-order', [
      loggedSet('s0', { position: 0, done: true }),
      loggedSet('s1', { position: 1, done: true })
    ]);
    const draft = { ...session, exercises: [row] };
    const removal = withSetRemoved(draft, 0, 0)!;
    const restored = withSetRestored(removal.next, removal.removed)!;
    expect(restored.exercises[0].sets.map(s => s.id)).toEqual(['s0', 's1']);
    expect(restored.exercises[0].sets.map(s => s.position)).toEqual([0, 1]);
  });
});

describe('adding a set', () => {
  it('repeats a timed prescription without copying recorded time or inventing effort', () => {
    const timed = exercise('hold', [loggedSet('hold-1', { reps: null, durationSeconds: 45 })]);
    timed.trackingMode = 'duration';
    timed.prescription = [{ ...blankPrescription(), repMin: null, repMax: null, repsText: '45 sec', targetRpe: null }];
    const added = withSetAdded({ ...session, exercises: [timed] }, 0).exercises[0];
    expect(added.prescription[1]).toMatchObject({ repMin: null, repMax: null, repsText: '45 sec', targetRpe: null, rir: null });
    expect(added.sets[1]).toMatchObject({ reps: null, durationSeconds: null, done: false });
  });

  it('does not invent a target for an unplanned timed set', () => {
    const timed = { ...exercise('hold', []), trackingMode: 'duration' as const, prescription: [] };
    const added = withSetAdded({ ...session, templateId: null, exercises: [timed] }, 0).exercises[0];
    expect(added.prescription[0]).toMatchObject({ repMin: null, repMax: null, targetRpe: null, repsText: null, restSeconds: null });
  });

  it('inherits the account default rest in a blank workout until the exercise rest is explicitly changed', () => {
    const chosen = { id: 'bench', slug: 'bench', name: 'Bench press', muscle: 'Chest', equipment: 'Barbell', aliases: [], loadStepKg: 2.5 };
    const unplanned: Session = { ...session, templateId: null, programId: null, exercises: [addedSessionExercise(chosen, 0)] };
    const secondSet = withSetAdded(unplanned, 0);
    expect(exerciseRestSeconds(secondSet.exercises[0], 180)).toBe(180);
    expect(restSecondsAfter(secondSet.exercises[0], 1, 180)).toBe(180);

    const edited: Session = { ...secondSet, exercises: [withExerciseRestSeconds(secondSet.exercises[0], 120)] };
    const thirdSet = withSetAdded(edited, 0);
    expect(restSecondsAfter(thirdSet.exercises[0], 2, 180)).toBe(120);

    const noRest: Session = { ...thirdSet, exercises: [withExerciseRestSeconds(thirdSet.exercises[0], 0)] };
    const fourthSet = withSetAdded(noRest, 0);
    expect(restSecondsAfter(fourthSet.exercises[0], 3, 180)).toBe(0);
  });

  it('keeps the program reserve target on the added set', () => {
    const planned = exercise('rir', [loggedSet('rir-1')]);
    planned.prescription = [{ ...blankPrescription(), rir: '1-2' }];
    const added = withSetAdded({ ...session, exercises: [planned] }, 0).exercises[0];
    expect(added.prescription[1].rir).toBe('1-2');
  });

  it('does not carry a warm-up dash onto a working set', () => {
    const warm = exercise('warm', [loggedSet('warm-1', { warmup: true })]);
    warm.prescription = [{ ...blankPrescription(), warmup: true, rir: '-', targetRpe: 8 }];
    const added = withSetAdded({ ...session, exercises: [warm] }, 0).exercises[0];
    expect(added.prescription[1]).toMatchObject({ warmup: false, rir: null, targetRpe: null });
  });

  it('does not invent a 2 RIR target when adding a set to an unplanned exercise', () => {
    const unplanned = exercise('unplanned', [loggedSet('u1', { weightKg: null, reps: null })]);
    unplanned.prescription = [{ ...blankPrescription(), repMin: null, repMax: null, targetRpe: null, rir: null }];
    const added = withSetAdded({ ...session, exercises: [unplanned] }, 0).exercises[0];
    expect(added.prescription[1]).toMatchObject({ repMin: null, repMax: null, targetRpe: null, rir: null });
  });

  it('repeats the previous load and reps as an unlogged set', () => {
    const added = withSetAdded(session, 0).exercises[0];
    expect(added.sets).toHaveLength(4);
    expect(added.sets[3]).toMatchObject({ weightKg: 60, reps: 8, rpe: null, done: false, warmup: false });
    expect(added.prescription).toHaveLength(4);
  });

  it('copies load and targets from the closest earlier straight, non-AMRAP working set when adding after AMRAP', () => {
    const row = exercise('amrap-copy', [
      loggedSet('w1', { position: 0, weightKg: 40, reps: 5, warmup: true }),
      loggedSet('s1', { position: 1, weightKg: 80, reps: 8 }),
      loggedSet('d1', { position: 2, weightKg: 60, reps: 12 }),
      loggedSet('a1', { position: 3, weightKg: 70, reps: 10, rpe: 10, rir: '0' })
    ]);
    row.prescription = [
      { ...blankPrescription(), warmup: true, repMin: 5, repMax: 5, rir: null, targetRpe: null },
      { ...blankPrescription(), repMin: 6, repMax: 8, targetRpe: null, rir: '2', restSeconds: 150 },
      { ...blankPrescription(), repMin: 10, repMax: 12, notes: 'Dropset', targetRpe: null, rir: '1', restSeconds: 60 },
      { ...blankPrescription(), repMin: 1, repMax: 1, repsText: 'AMRAP', notes: 'To failure / AMRAP', targetRpe: 10, rir: '0', restSeconds: 90 }
    ];
    const added = withSetAdded({ ...session, exercises: [row] }, 0).exercises[0];
    expect(added.sets[4]).toMatchObject({ weightKg: 80, reps: 8, rpe: null, done: false, warmup: false });
    expect(added.prescription[4]).toMatchObject({ repMin: 6, repMax: 8, targetRpe: null, rir: '2', restSeconds: 150, notes: null, repsText: null, warmup: false });
  });

  it('leaves reps and effort empty when adding after AMRAP with no earlier straight working set', () => {
    const row = exercise('amrap-only', [
      loggedSet('w1', { position: 0, weightKg: 40, reps: 5, warmup: true }),
      loggedSet('a1', { position: 1, weightKg: 70, reps: 1, rpe: 10, rir: '0' })
    ]);
    row.prescription = [
      { ...blankPrescription(), warmup: true, repMin: 5, repMax: 5, rir: null, targetRpe: null },
      { ...blankPrescription(), repMin: 1, repMax: 1, repsText: 'AMRAP', notes: 'To failure / AMRAP', targetRpe: 10, rir: '0', restSeconds: 90 }
    ];
    const added = withSetAdded({ ...session, exercises: [row] }, 0).exercises[0];
    expect(added.sets[2]).toMatchObject({ weightKg: 70, reps: null, rpe: null, done: false, warmup: false });
    expect(added.prescription[2]).toMatchObject({ repMin: null, repMax: null, repsText: null, targetRpe: null, rir: null, restSeconds: 90, notes: null, warmup: false });
  });
});

describe('set numbering', () => {
  it('counts warm-ups and working sets separately', () => {
    const withWarmup = exercise('w', [loggedSet('w1', { warmup: true }), loggedSet('w2'), loggedSet('w3')]);
    expect(setNumberLabel(withWarmup, 0)).toEqual({ label: 'W1', warmup: true });
    expect(setNumberLabel(withWarmup, 1)).toEqual({ label: '1', warmup: false });
    expect(setNumberLabel(withWarmup, 2)).toEqual({ label: '2', warmup: false });
  });

  it('finds the first set still to log', () => {
    expect(nextPendingSet(session.exercises[0])).toBe(1);
    expect(nextPendingSet(undefined)).toBe(-1);
  });
});

describe('effort values', () => {
  it('round-trips RIR through the stored RPE and RIR fields', () => {
    expect(effortPatch(2)).toEqual({ rpe: 8, rir: '2' });
    expect(effortPatch(5)).toEqual({ rpe: null, rir: '5+' });
    expect(effortPatch(null)).toEqual({ rpe: null, rir: null });
    expect(effortValue(loggedSet('e', effortPatch(2)))).toBe(2);
    expect(effortValue(loggedSet('e', effortPatch(5)))).toBe(5);
    expect(effortValue(loggedSet('e'))).toBeNull();
  });
});

describe('withServerFlags', () => {
  const session = (canRestore: boolean, reps = 8): Session => ({
    id: 'workout', templateId: 'day', programId: null, name: 'Push', note: '', active: true, startedAt: '2026-10-04T08:00:00Z',
    finishedAt: null, revision: 1, volumeKg: null, completedSets: 0, warmupSets: 0,
    exercises: [{ id: 'bench', exerciseId: 'bench-id', name: 'Bench', position: 0, note: '', prescription: [], sequenceGroup: '',
      substitutions: [], progression: null, canRestore,
      sets: [{ id: 'set', position: 0, weightKg: 60, reps, rpe: null, done: false, warmup: false }] }]
  });

  it('shows Restore default once the server reports a changed plan, keeping local values', () => {
    const merged = withServerFlags(session(false, 10), session(true, 8));

    expect(merged.exercises[0].canRestore).toBe(true);
    expect(merged.exercises[0].sets[0].reps).toBe(10);
  });

  it('returns the same draft when nothing changed', () => {
    const draft = session(false);
    expect(withServerFlags(draft, session(false))).toBe(draft);
  });

  it('picks up PR baselines from a save without replacing the lifter’s entries', () => {
    const draft = session(false, 10);
    const saved = session(false, 8);
    const records = [{ loadModel: 'external', resistanceMode: 'external', loadKg: 60, reps: 8 }] as const;
    saved.exercises[0].previousBestE1rmKg = 76;
    saved.exercises[0].previousRepRecords = [...records];
    const holds = [{ loadModel: 'external', resistanceMode: 'external', loadKg: 60, seconds: 45 }] as const;
    saved.exercises[0].previousHoldRecords = [...holds];
    const merged = withServerFlags(draft, saved).exercises[0];
    expect(merged.previousBestE1rmKg).toBe(76);
    expect(merged.previousRepRecords).toEqual(records);
    expect(merged.previousHoldRecords).toEqual(holds);
    expect(merged.sets[0].reps).toBe(10);
  });
});

describe('exercise removal navigation', () => {
  it('keeps the open exercise unless it was the last one', () => {
    expect(indexAfterRemoval(0, 2)).toBe(0);
    expect(indexAfterRemoval(1, 2)).toBe(1);
    expect(indexAfterRemoval(2, 2)).toBe(1);
    expect(indexAfterRemoval(3, 0)).toBe(0);
  });
});

describe('logging sets in order', () => {
  it('names the first earlier set still to log', () => {
    const row = exercise('order', [loggedSet('o1', { done: true }), loggedSet('o2'), loggedSet('o3'), loggedSet('o4')]);
    expect(earlierPendingSet(row, 0)).toBe(-1);
    expect(earlierPendingSet(row, 1)).toBe(-1);
    expect(earlierPendingSet(row, 3)).toBe(1);
    expect(setOrderProblem(row, 3)).toBe('Log set 2 first, or remove it if you are skipping it.');
    expect(setOrderProblem(row, 1)).toBeNull();
  });
});

describe('workout timing helpers', () => {
  it('clamps client timestamps to at least startedAt and pausedAt', () => {
    const startedAt = '2026-09-21T08:00:00.000Z';
    const pausedAt = '2026-09-21T08:15:00.000Z';
    expect(workoutEventIso({ startedAt, pausedAt: null }, Date.parse('2026-09-21T07:59:50.000Z'))).toBe(startedAt);
    expect(workoutEventIso({ startedAt, pausedAt }, Date.parse('2026-09-21T08:14:55.000Z'))).toBe(pausedAt);
  });

  it('shortens a stalled workout via pausedSeconds and lengthens past wall time via startedAt', () => {
    const base: Session = {
      id: 's1', templateId: null, programId: null, name: 'Upper', startedAt: '2026-09-21T08:00:00.000Z', finishedAt: null,
      pausedAt: null, pausedSeconds: 0, note: '', active: true, revision: 1, volumeKg: 0, completedSets: 0, warmupSets: 0,
      exercises: []
    };
    const shortened = withAdjustedDuration(base, 105 * 60, '2026-09-21T11:00:00.000Z');
    expect(shortened.startedAt).toBe(base.startedAt);
    expect(shortened.pausedSeconds).toBe(75 * 60);

    const lengthened = withAdjustedDuration(base, 20 * 60, '2026-09-21T08:05:00.000Z');
    expect(lengthened.pausedSeconds).toBe(0);
    expect(lengthened.startedAt).toBe('2026-09-21T07:45:00.000Z');

    const paused = withAdjustedDuration({ ...base, pausedAt: '2026-09-21T10:00:00.000Z' }, 60 * 60, '2026-09-21T11:00:00.000Z');
    expect(paused.startedAt).toBe(base.startedAt);
    expect(paused.pausedSeconds).toBe(60 * 60);
  });
});

describe('superset ordering and positions in a workout', () => {
  const workoutWith = (groups: Array<[string, string]>): Session => ({
    ...session,
    exercises: groups.map(([id, sequenceGroup], position) => ({ ...exercise(id, [loggedSet(`${id}-1`)]), sequenceGroup, position }))
  });
  const shape = (draft: Session) => draft.exercises.map(ex => `${ex.position}:${ex.id}:${ex.sequenceGroup}`);

  it('gathers paired exercises, renumbers positions, and clears orphan labels on unlink/remove', () => {
    const start = workoutWith([['e1', ''], ['e2', ''], ['e3', ''], ['e4', '']]);
    const paired = withExercisesPaired(start, 'e1', 'e3');
    expect(shape(paired)).toEqual(['0:e1:A1', '1:e3:A2', '2:e2:', '3:e4:']);
    expect(activeIndexForNext(start, paired, 2)).toBe(1);

    const tripled = withExercisesPaired(paired, 'e1', 'e4');
    expect(shape(tripled)).toEqual(['0:e1:A1', '1:e3:A2', '2:e4:A3', '3:e2:']);

    const unlinked = withExerciseUnlinked(tripled, 'e3');
    expect(shape(unlinked)).toEqual(['0:e1:A1', '1:e4:A2', '2:e3:', '3:e2:']);
    expect(activeIndexForNext(tripled, unlinked, 1)).toBe(2);

    const removed = withExerciseRemoved(unlinked, 0);
    expect(shape(removed)).toEqual(['0:e4:', '1:e3:', '2:e2:']);
    expect(activeIndexForNext(unlinked, removed, 0)).toBe(0);
    expect(activeIndexForNext(unlinked, removed, 2)).toBe(1);
  });

  it('reorders and renumbers inside a group, moves the whole group outside, and never splits a group on drop', () => {
    const group = workoutWith([['a', 'A1'], ['b', 'A2'], ['c', 'A3'], ['d', '']]);
    expect(shape(withExerciseMoved(group, 2, 0))).toEqual(['0:c:A1', '1:a:A2', '2:b:A3', '3:d:']);
    expect(shape(withExerciseMoved(group, 0, 3))).toEqual(['0:d:', '1:a:A1', '2:b:A2', '3:c:A3']);

    const outside = workoutWith([['x', ''], ['a', 'A1'], ['b', 'A2'], ['c', 'A3'], ['y', '']]);
    expect(shape(withExerciseMoved(outside, 0, 2))).toEqual(['0:a:A1', '1:b:A2', '2:c:A3', '3:x:', '4:y:']);
    expect(shape(withExerciseMoved(outside, 4, 2))).toEqual(['0:x:', '1:y:', '2:a:A1', '3:b:A2', '4:c:A3']);
    expect(activeIndexForNext(outside, withExerciseMoved(outside, 0, 2), 1)).toBe(0);
  });
});
