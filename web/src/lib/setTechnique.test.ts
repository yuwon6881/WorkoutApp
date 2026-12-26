import { describe, expect, it } from 'vitest';
import type { LoggedSet, Session, SessionExercise } from '../types';
import { checkLivePr } from './livePr';
import { isStrengthSet, setTechnique } from './setTechnique';
import { blankPrescription, withSetRemoved } from './workoutDraft';

describe('setTechnique', () => {
  it('matches the server classification', () => {
    expect(setTechnique({ notes: 'Myo-reps', warmup: false })).toBe('myoreps');
    expect(setTechnique({ notes: 'Long-length partials', warmup: false })).toBe('lengthenedPartials');
    expect(setTechnique({ notes: 'Integrated partials', warmup: false })).toBe('integratedPartials');
    expect(setTechnique({ notes: 'Partial reps (top half)', warmup: false })).toBe('partials');
    expect(setTechnique({ notes: 'DROP SET', warmup: false })).toBe('dropset');
  });

  it('treats failure, plain notes, warm-ups and missing plans as straight sets', () => {
    expect(setTechnique({ notes: 'To failure / AMRAP', warmup: false })).toBeNull();
    expect(setTechnique({ notes: 'Pause at the bottom', warmup: false })).toBeNull();
    expect(setTechnique({ notes: 'Myo-reps', warmup: true })).toBeNull();
    expect(setTechnique(undefined)).toBeNull();
  });

  it.each([
    ['Full ROM, no partials', null],
    ['Avoid partial reps', null],
    ['Not a drop set', null],
    ['No lengthened partials', null],
    ['No rest, then drop set', 'dropset'],
    ['Do not skip the drop set', 'dropset'],
    ['Lengthened partials', 'lengthenedPartials']
  ] as const)('handles negated technique note "%s" as %s', (notes, expected) => {
    expect(setTechnique({ notes, warmup: false })).toBe(expected);
  });

  it('uses list position instead of stale set.position after deleting a warm-up', () => {
    const makeSet = (id: string, position: number, warmup = false, done = false): LoggedSet => ({
      id, position, weightKg: 100, reps: 8, rpe: 9, rir: '1', done, warmup, resistanceMode: 'external'
    });
    const exercise: SessionExercise = {
      id: 'ex', exerciseId: 'bench', name: 'Bench press', position: 0, note: '', sequenceGroup: '',
      substitutions: [], progression: null, loadModel: 'external', previousBestE1rmKg: 100,
      sets: [makeSet('w', 0, true), makeSet('s1', 1, false, false), makeSet('s2', 2, false, true), makeSet('d', 3, false, true)],
      prescription: [
        { ...blankPrescription(), warmup: true },
        blankPrescription(),
        blankPrescription(),
        { ...blankPrescription(), notes: 'Dropset' }
      ]
    };
    const draft: Session = {
      id: 's', templateId: 't', programId: null, name: 'Push', note: '', active: true,
      startedAt: '2026-12-25T08:00:00Z', finishedAt: null, revision: 1, volumeKg: null,
      completedSets: 0, warmupSets: 0, exercises: [exercise]
    };

    const after = withSetRemoved(draft, 0, 0)!.next.exercises[0];
    expect(after.sets.map(set => set.position)).toEqual([0, 1, 2]);
    // Second straight set beats 100 kg e1RM; drop set never earns a record.
    expect(isStrengthSet(after, after.sets[1])).toBe(true);
    expect(checkLivePr(after, 1)?.kind).toBe('e1rm');
    expect(isStrengthSet(after, after.sets[2])).toBe(false);
    expect(checkLivePr(after, 2)).toBeNull();

    // Even if a caller still holds stale set.position values, lookup follows exercise.sets order.
    const staleStraight = { ...after.sets[1], position: 2 };
    const staleDrop = { ...after.sets[2], position: 1 };
    expect(isStrengthSet(after, staleStraight)).toBe(true);
    expect(isStrengthSet(after, staleDrop)).toBe(false);
  });
});
