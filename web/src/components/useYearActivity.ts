import { useEffect, useState } from 'react';
import type { WorkoutActivityItem } from '../types';
import { api } from '../lib/api';
import { viewReadCache } from '../lib/viewReadCache';

type YearRead = { key: string; items: WorkoutActivityItem[] };
type RangeRead = { key: string; first: string | null };

function readYear(yearKey: string, refreshKey: unknown): WorkoutActivityItem[] | undefined {
  return viewReadCache.get<WorkoutActivityItem[]>(yearKey, refreshKey)
    ?? viewReadCache.getStale<WorkoutActivityItem[]>(yearKey);
}

function readRange(rangeKey: string, refreshKey: unknown): string | null | undefined {
  const exact = viewReadCache.get<string | null>(rangeKey, refreshKey);
  if (exact !== undefined) return exact;
  return viewReadCache.getStale<string | null>(rangeKey);
}

/**
 * The calendar sheet's data: one activity read per year (a whole year fits the server's one-year
 * range), so turning months never waits, plus the earliest workout date that bounds the years and
 * months offered. Both hydrate from the account-scoped read cache and refresh when connected.
 */
export function useYearActivity({ year, accountId, activeWorkoutId, refreshKey, enabled = true }: {
  year: number;
  accountId: string;
  activeWorkoutId: string | null;
  refreshKey: unknown;
  enabled?: boolean;
}) {
  const yearKey = `${accountId}:activity-year:${year}:${activeWorkoutId ?? ''}`;
  const rangeKey = `${accountId}:activity-range`;
  const cachedYear = readYear(yearKey, refreshKey);
  const cachedRange = readRange(rangeKey, refreshKey);
  const [yearRead, setYearRead] = useState<YearRead | null>(() => cachedYear ? { key: yearKey, items: cachedYear } : null);
  const [rangeRead, setRangeRead] = useState<RangeRead | null>(() => cachedRange !== undefined ? { key: rangeKey, first: cachedRange } : null);
  const [error, setError] = useState('');

  useEffect(() => {
    const cached = readYear(yearKey, refreshKey);
    if (cached) setYearRead({ key: yearKey, items: cached });
    if (!enabled) {
      setError(cached ? '' : 'Connect to load this year.');
      return;
    }
    if (viewReadCache.fresh(yearKey, refreshKey)) return;
    const controller = new AbortController();
    setError('');
    api.activity(`${year}-01-01`, `${year}-12-31`, controller.signal)
      .then(items => {
        viewReadCache.set(yearKey, refreshKey, items);
        if (!controller.signal.aborted) setYearRead({ key: yearKey, items });
      })
      .catch(() => {
        if (!controller.signal.aborted && !cached) setError('This year could not be loaded.');
      });
    return () => controller.abort();
  }, [year, yearKey, refreshKey, enabled]);

  useEffect(() => {
    const cached = readRange(rangeKey, refreshKey);
    if (cached !== undefined) setRangeRead({ key: rangeKey, first: cached });
    if (!enabled || viewReadCache.fresh(rangeKey, refreshKey)) return;
    const controller = new AbortController();
    api.activityRange(controller.signal)
      .then(({ first }) => {
        viewReadCache.set(rangeKey, refreshKey, first);
        if (!controller.signal.aborted) setRangeRead({ key: rangeKey, first });
      })
      // Without the range only the current year is offered; the months still load.
      .catch(() => undefined);
    return () => controller.abort();
  }, [rangeKey, refreshKey, enabled]);

  return {
    items: yearRead?.key === yearKey ? yearRead.items : cachedYear ?? null,
    first: rangeRead?.key === rangeKey ? rangeRead.first : cachedRange ?? null,
    error
  };
}
