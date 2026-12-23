import { useEffect, useRef, useState } from 'react';
import type { ExerciseHistoryPage } from '../types';
import { api } from '../lib/api';
import { useCachedViewRead } from './useCachedViewRead';

const FIRST_PAGE = 20;
const LARGEST_PAGE = 80;

/// A refresh answers with only the first page, so the pages already loaded stay below it as long as
/// they still belong to the same history.
export function keepLoadedPages(previous: ExerciseHistoryPage | null, fresh: ExerciseHistoryPage): ExerciseHistoryPage {
  if (!previous || previous.rows.length <= fresh.rows.length || previous.totalRows !== fresh.totalRows) return fresh;
  if (fresh.rows.some((row, index) => previous.rows[index].sessionId !== row.sessionId)) return fresh;
  return { ...previous, years: fresh.years, rows: [...fresh.rows, ...previous.rows.slice(fresh.rows.length)] };
}

/// The page after everything read so far. Pages double up to a limit, so years of workouts take a few
/// presses rather than dozens.
export function nextPage({ page, size }: Pick<ExerciseHistoryPage, 'page' | 'size'>): { page: number; size: number } {
  const read = (page + 1) * size;
  const next = Math.min(LARGEST_PAGE, Math.max(FIRST_PAGE, read));
  return read % next === 0 ? { page: read / next, size: next } : { page: page + 1, size };
}

/// Adds a page below the loaded rows. A workout finished meanwhile shifts the pages by one, so a row
/// already listed is not repeated, and a short page is the end whatever the total said.
export function appendPage(loaded: ExerciseHistoryPage, next: ExerciseHistoryPage): ExerciseHistoryPage {
  const known = new Set(loaded.rows.map(row => row.sessionId));
  const rows = [...loaded.rows, ...next.rows.filter(row => !known.has(row.sessionId))];
  return { ...loaded, rows, page: next.page, size: next.size, totalRows: next.rows.length < next.size ? rows.length : Math.max(next.totalRows, rows.length) };
}

/// Set-level history, read when the History tab opens and kept in the view cache. `year` opens the
/// history at one calendar year; without it the newest workouts come first.
export function useExerciseHistory(exerciseId: string, enabled: boolean, year: number | null = null) {
  const key = `exercise-history:${exerciseId}${year === null ? '' : `:${year}`}`;
  const loaded = useRef<{ key: string; page: ExerciseHistoryPage } | null>(null);
  const read = useCachedViewRead(key, 2,
    async signal => keepLoadedPages(loaded.current?.key === key ? loaded.current.page : null,
      await api.exerciseHistory(exerciseId, { year }, signal)), enabled);
  if (read.value) loaded.current = { key, page: read.value };
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState('');
  const controller = useRef<AbortController | null>(null);

  function stopLoading() {
    controller.current?.abort();
    controller.current = null;
    setLoadingMore(false);
    setMoreError('');
  }
  useEffect(() => stopLoading, [key]);

  async function loadMore() {
    const page = read.value;
    if (!page || controller.current || page.rows.length >= page.totalRows) return;
    const active = new AbortController();
    controller.current = active;
    setLoadingMore(true);
    setMoreError('');
    try {
      const next = await api.exerciseHistory(exerciseId, { ...nextPage(page), year }, active.signal);
      if (!active.signal.aborted) read.replace(appendPage(page, next));
    } catch (failure) {
      if (!active.signal.aborted) setMoreError(failure instanceof Error ? failure.message : 'Could not load more workouts.');
    } finally {
      if (controller.current === active) {
        controller.current = null;
        setLoadingMore(false);
      }
    }
  }

  function reset() {
    stopLoading();
    loaded.current = null;
    read.update(() => undefined);
  }

  return { page: read.value ?? null, loading: read.loading, error: read.error, retry: read.refresh, loadingMore, moreError, loadMore, reset };
}
