import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkoutActivityItem } from '../types';
import { api } from '../lib/api';
import { localDate, weekDays } from '../lib/training';
import { viewReadCache } from '../lib/viewReadCache';
import { replacingShown } from '../lib/serverWait';

/// How long the calendar must stand still before a week the loaded window does not cover is read.
/// Flicking through weeks asks the server for nothing, so a fast run of swipes stays smooth.
export const CALENDAR_SETTLE_MS = 600;

interface ActivityRead {
  scope: string;
  version: unknown;
  from: string;
  to: string;
  items: WorkoutActivityItem[];
  stale?: boolean;
}

/// The week on screen plus the one on either side, so a single swipe lands on data already read.
function activityWindow(offset: number) {
  return { from: localDate(weekDays(offset - 1)[0]), to: localDate(weekDays(offset + 1)[6]) };
}

function cachedRead(scope: string, key: string, from: string, to: string, version: unknown, allowStale: boolean): ActivityRead | null {
  const exact = viewReadCache.get<WorkoutActivityItem[]>(key, version);
  if (exact) return { scope, version, from, to, items: exact };
  if (!allowStale) return null;
  const stale = viewReadCache.getStale<WorkoutActivityItem[]>(key);
  return stale ? { scope, version, from, to, items: stale, stale: true } : null;
}

export function useCalendarActivity({ offset, accountId, activeWorkoutId, refreshKey, weekFrom, weekTo, enabled = true }: {
  offset: number;
  accountId: string;
  activeWorkoutId: string | null;
  refreshKey: unknown;
  weekFrom: string;
  weekTo: string;
  enabled?: boolean;
}) {
  const { from, to } = useMemo(() => activityWindow(offset), [offset]);
  const scope = `${accountId}:${activeWorkoutId ?? ''}`;
  const key = `${accountId}:activity:${from}:${to}:${activeWorkoutId ?? ''}`;
  // Offline, a workout just opened or finished here leaves the days before it as they were read.
  const cached = cachedRead(scope, key, from, to, refreshKey, true)
    ?? (enabled || !activeWorkoutId ? null : cachedRead(scope, `${accountId}:activity:${from}:${to}:`, from, to, refreshKey, true));
  const [read, setRead] = useState<ActivityRead | null>(() => cached);
  const [error, setError] = useState('');
  const previousOffset = useRef(offset);

  useEffect(() => {
    const snapshot = cachedRead(scope, key, from, to, refreshKey, true);
    if (snapshot) setRead(snapshot);
    if (!enabled) {
      setError('');
      return;
    }
    const moved = previousOffset.current !== offset;
    previousOffset.current = offset;
    setError('');
    if (viewReadCache.fresh(key, refreshKey)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const read = api.activity(from, to, controller.signal);
      (snapshot ? replacingShown(read) : read)
        .then(items => {
          if (controller.signal.aborted) return;
          viewReadCache.set(key, refreshKey, items);
          setRead({ scope, version: refreshKey, from, to, items });
        })
        .catch(() => {
          if (!controller.signal.aborted && !snapshot) setError('Calendar could not be refreshed.');
        });
    }, moved ? CALENDAR_SETTLE_MS : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, scope, key, from, to, offset, refreshKey]);

  const activeRead = (read && read.scope === scope && read.from <= weekFrom && read.to >= weekTo
    && (!enabled || read.version === refreshKey || !cached || cached.stale))
    ? read
    : cached;
  // A week inside the window already read (or hydrated from the account read cache) shows at once
  // while a background refresh runs; only a week no cache or read covers stays unknown.
  const covered = activeRead !== null && activeRead.scope === scope
    && activeRead.from <= weekFrom && activeRead.to >= weekTo;
  const items = useMemo(() => (activeRead && activeRead.scope === scope ? activeRead.items : []), [activeRead, scope]);
  return { items, loading: !covered, error };
}
