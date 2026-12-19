import { useEffect, useState } from 'react';
import type { Exercise, SessionExercise, Unit } from '../types';
import { api } from '../lib/api';
import { exerciseLoadGrid } from '../lib/exerciseLoadGrid';
import { loadAdjustable } from '../lib/exerciseLoads';

export type WeightSettings = Pick<Exercise, 'loadStepKg' | 'availableLoadsKg'>;

const gridKey = (value: WeightSettings | null | undefined) =>
  value ? `${value.loadStepKg}:${value.availableLoadsKg?.join(',') ?? ''}` : 'none';

/** Resolves the active exercise's load grid from the session, catalog, focused read, or a just-saved edit. */
export function useActiveExerciseLoads(
  exercise: SessionExercise,
  exercises: Exercise[],
  libraryExercise: Exercise | undefined,
  unit: Unit
) {
  const [focusedLoads, setFocusedLoads] = useState<WeightSettings | null>(null);
  const [savedLoads, setSavedLoads] = useState<{
    exerciseId: string; unit: Unit; settings: WeightSettings; baseKey: string;
  } | null>(null);
  const hasSessionGrid = exercise.loadStepKg != null || Boolean(exercise.availableLoadsKg?.length);
  const sessionGrid = hasSessionGrid ? exerciseLoadGrid(exercise, exercises, unit) : null;
  const sessionLoads = sessionGrid
    ? { loadStepKg: sessionGrid.stepKg, availableLoadsKg: sessionGrid.availableLoadsKg }
    : null;

  useEffect(() => {
    setFocusedLoads(null);
    if (hasSessionGrid || libraryExercise || !exercise.exerciseId || !loadAdjustable(exercise)) return;
    const controller = new AbortController();
    void api.exerciseLoadSettings(exercise.exerciseId, unit, controller.signal).then(settings => {
      if (!controller.signal.aborted) setFocusedLoads(settings);
    }).catch(() => { /* Explicit load entry and durable offline logging remain available. */ });
    return () => controller.abort();
  }, [exercise.exerciseId, exercise.loadModel, libraryExercise, hasSessionGrid, unit]);

  const externalLoads = sessionLoads ?? libraryExercise;
  const externalKey = gridKey(externalLoads);
  const useSaved = Boolean(savedLoads && savedLoads.exerciseId === exercise.exerciseId && savedLoads.unit === unit
    && externalKey === savedLoads.baseKey);
  const resolvedLoads = useSaved && savedLoads ? savedLoads.settings : externalLoads ?? focusedLoads;

  useEffect(() => {
    if (savedLoads && (savedLoads.exerciseId !== exercise.exerciseId || savedLoads.unit !== unit
      || (externalKey !== savedLoads.baseKey && externalKey !== gridKey(savedLoads.settings)))) {
      setSavedLoads(null);
    }
  }, [savedLoads, exercise.exerciseId, unit, externalKey]);

  const rememberSavedLoads = (exerciseId: string, settings: WeightSettings) => {
    setSavedLoads({ exerciseId, unit, settings, baseKey: externalKey });
  };

  return { resolvedLoads, useSaved, rememberSavedLoads };
}
