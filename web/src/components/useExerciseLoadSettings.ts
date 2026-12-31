import { useCallback, useContext, useEffect, useState } from 'react';
import type { Unit } from '../types';
import type { ExerciseLoadSettings } from '../lib/exerciseLoads';
import { readLoads } from '../lib/exerciseLoadReads';
import { GymAvailabilityContext } from '../lib/gymAvailability';

/// One exercise's weight rule at the gym in use. Steps are resolved for one unit and one gym, so
/// settings read for another are never returned under this one.
export function useExerciseLoadSettings(exerciseId: string, unit: Unit) {
  const { gym } = useContext(GymAvailabilityContext);
  const gymId = gym?.active.id;
  const [read, setRead] = useState<{ exerciseId: string; unit: Unit; gymId?: string; attempt: number; settings?: ExerciseLoadSettings; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const current = read?.exerciseId === exerciseId && read.unit === unit && read.gymId === gymId && read.attempt === attempt ? read : null;

  useEffect(() => {
    const controller = new AbortController();
    const key = { exerciseId, unit, gymId, attempt };
    readLoads({ exerciseId, unit, gymId }, controller.signal).then(
      settings => { if (!controller.signal.aborted) setRead({ ...key, settings }); },
      failure => {
        if (!controller.signal.aborted) setRead({ ...key, error: failure instanceof Error ? failure.message : 'Could not load weight settings.' });
      });
    return () => controller.abort();
  }, [exerciseId, unit, gymId, attempt]);

  const settings = current?.settings ?? null;
  return {
    settings,
    error: current?.error ?? '',
    reload: useCallback(() => setAttempt(value => value + 1), []),
    /** Changes with every read, so an editor opened on one starts again from the next. */
    readKey: `${exerciseId}-${unit}-${gymId ?? ''}-${attempt}`,
    gymName: (settings?.gymProfileId && gym?.profiles.find(profile => profile.id === settings.gymProfileId)?.name) || gym?.active.name || 'your active gym'
  };
}
