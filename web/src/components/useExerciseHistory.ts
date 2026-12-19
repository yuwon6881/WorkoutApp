import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useCachedViewRead } from './useCachedViewRead';

/// Loads set-level history pages on demand when the exercise History tab opens, keeping Progress
/// reads free of set queries while giving History immediate flat set rows with SWR caching.
export function useExerciseHistory(exerciseId: string, enabled: boolean) {
  const read = useCachedViewRead(
    `exercise-history:${exerciseId}`,
    1,
    signal => api.exerciseHistory(exerciseId, 0, 20, signal),
    enabled
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const busy = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const currentId = useRef(exerciseId);
  currentId.current = exerciseId;

  useEffect(() => () => {
    controller.current?.abort();
    controller.current = null;
    busy.current = false;
    setLoadingMore(false);
  }, [exerciseId]);

  async function loadMore() {
    const page = read.value;
    if (!page || busy.current || page.rows.length >= page.totalRows) return;
    const targetId = exerciseId;
    const active = new AbortController();
    controller.current = active;
    busy.current = true;
    setLoadingMore(true);
    try {
      const next = await api.exerciseHistory(targetId, page.page + 1, page.size, active.signal);
      if (active.signal.aborted || currentId.current !== targetId) return;
      read.replace({
        ...page,
        rows: [...page.rows, ...next.rows],
        page: next.page,
        totalRows: next.totalRows
      });
    } catch (failure) {
      if (active.signal.aborted || currentId.current !== targetId) return;
      read.setError(failure instanceof Error ? failure.message : 'Could not load more exercise history.');
    } finally {
      if (controller.current === active) {
        controller.current = null;
        busy.current = false;
        setLoadingMore(false);
      }
    }
  }

  function reset() {
    controller.current?.abort();
    controller.current = null;
    busy.current = false;
    setLoadingMore(false);
    read.update(() => undefined);
  }

  return {
    page: read.value ?? null,
    loading: read.loading,
    error: read.error,
    retry: read.refresh,
    loadingMore,
    loadMore,
    reset
  };
}
