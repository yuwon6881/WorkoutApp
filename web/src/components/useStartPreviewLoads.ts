import { useContext, useEffect, useMemo, useState } from 'react';
import type { DraftWorkout, Exercise, Unit } from '../types';
import { api } from '../lib/api';
import { GymAvailabilityContext } from '../lib/gymAvailability';
import { previewLoadsByLine, type StartPreviewExercise } from '../lib/startPreviewLoads';

type LoadedPreview = {
  templateId: string;
  gymId: string | null;
  requestId: number;
  /** Null when the read failed: the preview then shows the printed prescription alone. */
  exercises: StartPreviewExercise[] | null;
};

export type StartPreviewLoads = {
  loads: ReadonlyMap<string, readonly (string | null | undefined)[]> | undefined;
  /** False while the planned weights for this day and gym are still being read. A preview waits for
      it so the weights do not arrive after the sets are drawn, replacing printed percentages and
      splitting grouped set lines, which pushed everything below them down. */
  settled: boolean;
};

/// Loads the server's planned weights for either read-only start preview, without retaining results
/// across a different day or a later opening of the same day.
export function useStartPreviewLoads(templateId: string | null, day: DraftWorkout | null, exercises: Exercise[], unit: Unit,
  requestId = 0): StartPreviewLoads {
  const { gym } = useContext(GymAvailabilityContext);
  const gymId = gym?.active.id ?? null;
  const [loaded, setLoaded] = useState<LoadedPreview | null>(null);

  useEffect(() => {
    if (!templateId) return;
    const controller = new AbortController();
    api.startPreview(templateId, controller.signal).then(preview => {
      if (!controller.signal.aborted) setLoaded({ templateId, gymId, requestId, exercises: preview });
    }).catch(() => {
      if (!controller.signal.aborted) setLoaded({ templateId, gymId, requestId, exercises: null });
    });
    return () => controller.abort();
  }, [templateId, gymId, requestId]);

  // Switching gym inside the preview keeps the previous gym's weights until the new ones answer,
  // so the switcher it was changed from stays put; another day or opening starts from nothing.
  const current = loaded && templateId && loaded.templateId === templateId && loaded.requestId === requestId
    ? loaded
    : null;
  const loads = useMemo(() => {
    if (!day || !current?.exercises) return undefined;
    const catalogById = new Map(exercises.map(exercise => [exercise.id, exercise]));
    const catalogByName = new Map(exercises.map(exercise => [exercise.name.toLowerCase().trim(), exercise]));
    const byLine = new Map(day.exercises.map(exercise => [exercise.lineId,
      (exercise.exerciseId ? catalogById.get(exercise.exerciseId) : undefined) ?? catalogByName.get(exercise.sourceName.toLowerCase().trim())]));
    return previewLoadsByLine(current.exercises, byLine, unit);
  }, [day, current, exercises, unit]);
  return { loads, settled: !templateId || current !== null };
}
