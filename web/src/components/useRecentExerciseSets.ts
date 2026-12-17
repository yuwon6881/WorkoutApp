import { useEffect, useState } from 'react';
import type { RecentExerciseSession, SessionExercise } from '../types';
import { api } from '../lib/api';

export type RecentSetsStatus = 'loading' | 'ready' | 'failed';

const RECENT_CACHE_TTL_MS = 5 * 60_000;
const recentCache = new Map<string, { sessions: RecentExerciseSession[]; fetchedAt: number }>();

export function clearRecentExerciseSetsCache(): void {
  recentCache.clear();
}

/// The last few finished sessions of an exercise, read from the account-authorized API and kept in
/// memory for the session so reopening Targets shows last time immediately without a loading flash.
/// Until it loads, offline, or for an exercise outside the library the list is empty and callers
/// fall back to the plan's targets rather than showing an error.
export function useRecentExerciseSets(exerciseId: SessionExercise['exerciseId']): { sessions: RecentExerciseSession[]; status: RecentSetsStatus } {
  const cached = exerciseId ? recentCache.get(exerciseId) : undefined;
  const [sessions, setSessions] = useState<RecentExerciseSession[]>(() => cached?.sessions ?? []);
  const [status, setStatus] = useState<RecentSetsStatus>(() => !exerciseId || cached ? 'ready' : 'loading');

  useEffect(() => {
    if (!exerciseId) {
      setSessions([]);
      setStatus('ready');
      return;
    }
    const entry = recentCache.get(exerciseId);
    if (entry) {
      setSessions(entry.sessions);
      setStatus('ready');
      if (Date.now() - entry.fetchedAt < RECENT_CACHE_TTL_MS) return;
    } else {
      setSessions([]);
      setStatus('loading');
    }
    const controller = new AbortController();
    api.recentExerciseSets(exerciseId, controller.signal)
      .then(rows => {
        if (controller.signal.aborted) return;
        recentCache.set(exerciseId, { sessions: rows, fetchedAt: Date.now() });
        setSessions(rows);
        setStatus('ready');
      })
      // History is a convenience; keep cached data if we had it, otherwise mark unavailable.
      .catch(() => {
        if (controller.signal.aborted) return;
        if (!entry) setStatus('failed');
      });
    return () => controller.abort();
  }, [exerciseId]);

  return { sessions, status };
}
