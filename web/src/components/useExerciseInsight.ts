import { useRef, useState } from 'react';
import type { ExerciseInsight } from '../types';
import { api } from '../lib/api';
import { forgetClearedHistory } from '../lib/historyReads';
import { useCachedViewRead } from './useCachedViewRead';

export function useExerciseInsight(exerciseId: string, onChanged?: () => Promise<void> | void) {
  const [range, setRange] = useState('3m');
  const read = useCachedViewRead(`insight:${exerciseId}:${range}`, 1, signal => api.exerciseInsight(exerciseId, range, signal));
  // The last insight shown for this exercise. A range change keeps it on screen until the new
  // range answers, so the chart, the records and the Range control itself never blank out.
  const held = useRef<{ exerciseId: string; insight: ExerciseInsight } | null>(null);
  const previous = held.current?.exerciseId === exerciseId ? held.current.insight : null;
  const fresh = read.value ?? null;
  if (fresh) held.current = { exerciseId, insight: fresh };

  async function historyCleared() {
    held.current = null;
    // Invalidate every range even before the shell's changed generation arrives.
    forgetClearedHistory();
    read.update(() => undefined);
    await onChanged?.();
    await read.refresh();
  }

  return { insight: fresh ?? previous, range, setRange, error: read.error, setError: read.setError, retry: read.refresh,
    /** The shown figures belong to the previous range while the chosen one is still being read. */
    rangeLoading: fresh === null && previous !== null && !read.error, historyCleared };
}
