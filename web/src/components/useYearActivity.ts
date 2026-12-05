import { useEffect, useState } from 'react';
import type { WorkoutActivityItem } from '../types';
import { api } from '../lib/api';
import { viewReadCache } from '../lib/viewReadCache';

type YearRead = { key: string; items: WorkoutActivityItem[] };
type RangeRead = { key: string; first: string | null };

/**
 * The calendar sheet's data: one activity read per year (a whole year fits the server's one-year
 * range), so turning months never waits, plus the earliest workout date that bounds the years and
 * months offered. Both sit in the transient view cache for the account and history generation.
 */
export function useYearActivity({ year, accountId, activeWorkoutId, refreshKey }: {
  year: number;
  accountId: string;
  activeWorkoutId: string | null;
  refreshKey: unknown;
}) {
  const yearKey = `${accountId}:activity-year:${year}:${activeWorkoutId ?? ''}`;
  const rangeKey = `${accountId}:activity-range`;
  const [yearRead, setYearRead] = useState<YearRead | null>(() => {
    const items = viewReadCache.get<WorkoutActivityItem[]>(yearKey, refreshKey);
    return items ? { key: yearKey, items } : null;
  });
  const [rangeRead, setRangeRead] = useState<RangeRead | null>(() => {
    const first = viewReadCache.get<string | null>(rangeKey, refreshKey);
    return first !== undefined ? { key: rangeKey, first } : null;
  });
  const [error, setError] = useState('');

  useEffect(() => {
    const cached = viewReadCache.get<WorkoutActivityItem[]>(yearKey, refreshKey);
    if (cached) setYearRead({ key: yearKey, items: cached });
    if (viewReadCache.fresh(yearKey, refreshKey)) return;
    const controller = new AbortController();
    setError('');
    api.activity(`${year}-01-01`, `${year}-12-31`, controller.signal)
      .then(items => {
        viewReadCache.set(yearKey, refreshKey, items);
        if (!controller.signal.aborted) setYearRead({ key: yearKey, items });
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('This year could not be loaded.');
      });
    return () => controller.abort();
  }, [year, yearKey, refreshKey]);

  useEffect(() => {
    if (viewReadCache.fresh(rangeKey, refreshKey)) return;
    const controller = new AbortController();
    api.activityRange(controller.signal)
      .then(({ first }) => {
        viewReadCache.set(rangeKey, refreshKey, first);
        if (!controller.signal.aborted) setRangeRead({ key: rangeKey, first });
      })
      // Without the range only the current year is offered; the months still load.
      .catch(() => undefined);
    return () => controller.abort();
  }, [rangeKey, refreshKey]);

  return {
    items: yearRead?.key === yearKey ? yearRead.items : null,
    first: rangeRead?.key === rangeKey ? rangeRead.first : null,
    error
  };
}
