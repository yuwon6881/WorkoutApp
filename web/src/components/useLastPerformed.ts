import { useMemo } from 'react';
import { api } from '../lib/api';
import type { ExerciseLastPerformed } from '../lib/lastPerformed';
import { viewReadCache } from '../lib/viewReadCache';
import { useViewReadScope } from '../lib/viewReadScope';
import { useCachedViewRead } from './useCachedViewRead';

export type LastPerformedRead = {
  map: ReadonlyMap<string, ExerciseLastPerformed>;
  settled: boolean;
};

/// Each exercise's last top set, for the library's cards, overview plan, and workout preview.
/// Reused in account-scoped memory between visits, defaulting to an empty map if unavailable.
export function useLastPerformedRead(enabled: boolean): LastPerformedRead {
  const read = useCachedViewRead('last-performed', 1, signal => api.lastPerformed(signal), enabled);
  const map = useMemo<ReadonlyMap<string, ExerciseLastPerformed>>(
    () => new Map((read.value ?? []).map(row => [row.exerciseId, row])),
    [read.value]
  );
  const settled = !enabled || !read.loading || read.value !== undefined || Boolean(read.error);
  return { map, settled };
}

/// Convenience selector for callers that display loaded "Last" labels without reserving layout.
export function useLastPerformed(enabled: boolean): ReadonlyMap<string, ExerciseLastPerformed> {
  return useLastPerformedRead(enabled).map;
}

/// Whether the exercise was ever logged, as far as a list already in memory can say; undefined without
/// one. It only sizes a placeholder, so it never asks the server.
export function useKnownLogged(exerciseId: string): boolean | undefined {
  const scope = useViewReadScope();
  return viewReadCache.getStale<ExerciseLastPerformed[]>(`${scope}:last-performed`)?.some(row => row.exerciseId === exerciseId);
}
