import { useContext, useEffect, useMemo, useState } from 'react';
import type { DraftWorkout, Exercise, Unit } from '../types';
import { api } from '../lib/api';
import { GymAvailabilityContext } from '../lib/gymAvailability';
import { dayPreviewLoads, startPreviewKey, type StartPreviewExercise } from '../lib/startPreviewLoads';
import { viewReadCache } from '../lib/viewReadCache';
import { useViewReadScope } from '../lib/viewReadScope';

type LoadedPreview = {
  templateId: string;
  gymId: string | null;
  requestId: number;
  /** Null when the read failed: the preview then shows the printed prescription alone. */
  exercises: StartPreviewExercise[] | null;
  /** Nobody was asked, so once there is a server its answer is still to come. */
  unasked?: boolean;
};

export type StartPreviewLoads = {
  loads: ReadonlyMap<string, readonly (string | null | undefined)[]> | undefined;
  /** False while the planned weights for this day and gym are still being read. A preview waits for
      it so the weights do not arrive after the sets are drawn, replacing printed percentages and
      splitting grouped set lines, which pushed everything below them down. */
  settled: boolean;
};

/// Loads the server's planned weights for either read-only start preview, reusing any cached copy
/// immediately (stale-while-revalidate) and refreshing silently when connected.
export function useStartPreviewLoads(templateId: string | null, day: DraftWorkout | null, exercises: Exercise[], unit: Unit,
  requestId = 0, live = true): StartPreviewLoads {
  const { gym } = useContext(GymAvailabilityContext);
  const scope = useViewReadScope();
  const gymId = gym?.active.id ?? null;
  const cacheKey = scope && templateId ? `${scope}:${startPreviewKey(templateId, gymId)}` : '';
  // Overview's quicker answer (NextWorkoutPlan.tsx) fills the sets until the full one is here.
  const glanceKey = `${cacheKey}:glance`;
  const cached = cacheKey
    ? viewReadCache.get<StartPreviewExercise[]>(cacheKey, 1) ?? viewReadCache.get<StartPreviewExercise[]>(glanceKey, 1)
      ?? viewReadCache.getStale<StartPreviewExercise[]>(cacheKey) ?? viewReadCache.getStale<StartPreviewExercise[]>(glanceKey)
    : undefined;
  const [loaded, setLoaded] = useState<LoadedPreview | null>(() => (
    templateId && cached ? { templateId, gymId, requestId, exercises: cached } : null
  ));

  useEffect(() => {
    if (!templateId) return;
    if (cached) setLoaded({ templateId, gymId, requestId, exercises: cached });
    if (!live) {
      if (!cached) setLoaded({ templateId, gymId, requestId, exercises: null, unasked: true });
      return;
    }
    if (cacheKey && requestId === 0 && viewReadCache.fresh(cacheKey, 1)) return;
    const controller = new AbortController();
    api.startPreview(templateId, controller.signal).then(preview => {
      if (controller.signal.aborted) return;
      if (cacheKey) viewReadCache.set(cacheKey, 1, preview);
      setLoaded({ templateId, gymId, requestId, exercises: preview });
    }).catch(() => {
      if (!controller.signal.aborted && !cached) setLoaded({ templateId, gymId, requestId, exercises: null });
    });
    return () => controller.abort();
  }, [templateId, gymId, requestId, live, cacheKey]);

  // Switching gym inside the preview keeps the previous gym's weights until the new ones answer,
  // so the switcher it was changed from stays put; another day or opening starts from cached or nothing.
  const current = loaded && templateId && loaded.templateId === templateId && loaded.requestId === requestId && !(live && loaded.unasked)
    ? loaded
    : templateId && cached ? { templateId, gymId, requestId, exercises: cached } : null;
  const loads = useMemo(() => day && current?.exercises ? dayPreviewLoads(day, current.exercises, exercises, unit) : undefined,
    [day, current, exercises, unit]);
  return { loads, settled: !templateId || current !== null };
}
