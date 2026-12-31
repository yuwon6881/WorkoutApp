import { useEffect, useState } from 'react';
import type { Exercise, SessionExercise, Unit } from '../types';
import { api } from '../lib/api';
import { exerciseLoadGrid } from '../lib/exerciseLoadGrid';
import { loadAdjustable } from '../lib/exerciseLoads';

export type WeightSettings = Pick<Exercise, 'loadStepKg' | 'availableLoadsKg'>;

/** Resolves the active exercise's load grid from the session (which holds a rule saved in the workout
 * from the moment it is saved), the catalog, or a focused read. */
export function useActiveExerciseLoads(
  exercise: SessionExercise,
  exercises: Exercise[],
  libraryExercise: Exercise | undefined,
  unit: Unit
): WeightSettings | null {
  const [focusedLoads, setFocusedLoads] = useState<WeightSettings | null>(null);
  const hasSessionGrid = exercise.loadStepKg != null || Boolean(exercise.availableLoadsKg?.length);

  useEffect(() => {
    setFocusedLoads(null);
    if (hasSessionGrid || libraryExercise || !exercise.exerciseId || !loadAdjustable(exercise)) return;
    const controller = new AbortController();
    void api.exerciseLoadSettings(exercise.exerciseId, unit, controller.signal).then(settings => {
      if (!controller.signal.aborted) setFocusedLoads(settings);
    }).catch(() => { /* Explicit load entry and durable offline logging remain available. */ });
    return () => controller.abort();
  }, [exercise.exerciseId, exercise.loadModel, libraryExercise, hasSessionGrid, unit]);

  if (!hasSessionGrid) return libraryExercise ?? focusedLoads;
  const grid = exerciseLoadGrid(exercise, exercises, unit);
  return { loadStepKg: grid.stepKg, availableLoadsKg: grid.availableLoadsKg };
}
