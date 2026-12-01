import { describe, expect, it } from 'vitest';
import type { LoggedSet } from '../types';
import { mockSession, mockSessionExercise } from '../components/nextWorkoutHeroTestFixtures';
import { activeWorkoutStep } from './activeWorkoutNow';

const set = (id: string, done: boolean, warmup = false) =>
  ({ id, position: 0, weightKg: 60, reps: 5, rpe: null, done, warmup }) as LoggedSet;

describe('activeWorkoutStep', () => {
  it('moves past an exercise whose only unticked set is an optional warm-up', () => {
    const session = mockSession({ exercises: [
      mockSessionExercise({ id: 'a', name: 'Squat', sets: [set('w', false, true), set('1', true), set('2', true)] }),
      mockSessionExercise({ id: 'b', name: 'Bench', sets: [set('3', true), set('4', false)] })
    ] });
    expect(activeWorkoutStep(session)).toEqual({ index: 1, step: 'Set 2 of 2', allDone: false });
  });

  it('is ready to finish once every working set is logged, as the header counts, warm-ups or not', () => {
    const session = mockSession({ exercises: [
      mockSessionExercise({ sets: [set('w', false, true), set('1', true), set('2', true)] })
    ] });
    expect(activeWorkoutStep(session)).toEqual({ index: 0, step: 'Every set logged', allDone: true });
  });

  it('names the warm-up only before the exercise\'s first working set', () => {
    const session = mockSession({ exercises: [
      mockSessionExercise({ sets: [set('w', false, true), set('1', false), set('2', false)] })
    ] });
    expect(activeWorkoutStep(session)).toEqual({ index: 0, step: 'Warm-up', allDone: false });
  });

  it('is absent for a workout with no exercises', () => {
    expect(activeWorkoutStep(mockSession({ exercises: [] }))).toBeNull();
  });
});
