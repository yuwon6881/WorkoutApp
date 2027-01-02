import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoggedSet, Session, SessionExercise } from '../types';
import type { Celebration } from './WorkoutCelebration';

let shown: Celebration | null = null;
vi.mock('react', () => ({
  useEffect: () => {},
  useState: () => [shown, (next: Celebration | null) => { shown = next; }]
}));
vi.mock('../lib/platform', () => ({ haptic: vi.fn() }));

import { useAfterLog } from './useAfterLog';

const plank = (sets: Partial<LoggedSet>[]): SessionExercise => ({ id: 'row', exerciseId: 'plank', name: 'Plank', position: 0, note: '',
  prescription: [], sequenceGroup: '', substitutions: [], progression: null, loadModel: 'reps_only', trackingMode: 'duration',
  previousHoldRecords: [{ loadModel: 'reps_only', resistanceMode: 'reps_only', loadKg: null, seconds: 60 }],
  sets: sets.map((set, position) => ({ id: `set-${position}`, position, weightKg: null, reps: null, rpe: null, done: false, warmup: false,
    resistanceMode: 'reps_only', ...set })) });
const workout = (exercise: SessionExercise) => ({ id: 'workout', exercises: [exercise] }) as Session;

describe('a personal best the moment a set is logged', () => {
  beforeEach(() => { shown = null; });

  it('counts the time of a hold whose running timer is stopped by the tick', () => {
    // The draft was read before the tick, so its set has no time yet: only the tick's own change does.
    const draft = workout(plank([{}]));
    useAfterLog({ unit: 'kg', onAdvance: () => {} }).afterLog(draft, 0, 0, { done: true, durationSeconds: 75 });
    expect(shown).toMatchObject({ title: 'New longest hold', exercise: 'Plank', figures: '1:15' });
  });

  it('says nothing for a hold no longer than the last', () => {
    useAfterLog({ unit: 'kg', onAdvance: () => {} }).afterLog(workout(plank([{ durationSeconds: 60 }])), 0, 0, { done: true });
    expect(shown).toBeNull();
  });
});
