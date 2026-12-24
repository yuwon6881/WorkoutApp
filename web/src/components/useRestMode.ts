import { useState } from 'react';
import type { SessionExercise } from '../types';
import { planRestRange, sessionHasRestRange, type RestMode } from '../lib/restRange';
import { exerciseRestSeconds, restSecondsAfter } from '../lib/restRules';

/// The session's rest preference for printed rest ranges. It lives in component state only, so
/// every workout starts balanced and the user is never asked to choose; a rest that is already
/// running keeps its deadline, and the choice only shapes the rests that start after it.
export function useRestMode(exercises: readonly SessionExercise[], accountDefault: number) {
  const [mode, setMode] = useState<RestMode>('balanced');
  return {
    mode,
    accountDefault,
    secondsAfter: (exercise: SessionExercise, setIndex: number) => restSecondsAfter(exercise, setIndex, accountDefault, mode),
    exerciseSeconds: (exercise: SessionExercise) => exerciseRestSeconds(exercise, accountDefault, mode),
    /** The rest the choice gives an exercise, or null when its plan prints no range for the choice to act on. */
    rangeSeconds: (exercise: SessionExercise | undefined) =>
      exercise && planRestRange(exercise, Math.max(0, exercise.prescription.findIndex(set => !set.warmup)))
        ? exerciseRestSeconds(exercise, accountDefault, mode) : null,
    /** Props for the top bar's rest selector, which only appears when the plan prints a range. */
    topBarProps: { restMode: mode, onRestModeChange: setMode, showRestMode: sessionHasRestRange(exercises) }
  };
}
