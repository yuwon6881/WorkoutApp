import type { HistorySummaryPage, WorkoutActivityItem } from '../types';
import { clearRecentExerciseSetsCache } from './recentSetsCache';
import { viewReadCache } from './viewReadCache';

/// Saved reads worked out from past workouts: records, last times, muscle shares and planned weights.
const DERIVED = /^(?:muscle-balance|last-performed|start-preview|insight|exercise-history|activity-range)(?::|$)/;
const LISTED = /^activity(?:-year)?:/;

/// After one workout was deleted. The lists of workouts stay readable without it, and whatever was worked
/// out with it goes, on this device too; the exercises, programs and other workouts are left alone.
export function forgetDeletedWorkout(sessionId: string): void {
  clearRecentExerciseSetsCache();
  viewReadCache.rewrite((name, value) => {
    if (name === `session:${sessionId}` || DERIVED.test(name)) return undefined;
    if (name === 'history') return withoutSession(value as HistorySummaryPage, sessionId);
    return LISTED.test(name) && Array.isArray(value) && (value as WorkoutActivityItem[]).some(item => item.id === sessionId)
      ? (value as WorkoutActivityItem[]).filter(item => item.id !== sessionId) : value;
  });
}

/// After an exercise's history was cleared, which reaches into every workout it was part of.
export function forgetClearedHistory(): void {
  clearRecentExerciseSetsCache();
  viewReadCache.rewrite((name, value) =>
    name === 'history' || name.startsWith('session:') || LISTED.test(name) || DERIVED.test(name) ? undefined : value);
}

function withoutSession(page: HistorySummaryPage, sessionId: string): HistorySummaryPage {
  const sessions = page.sessions.filter(session => session.id !== sessionId);
  return sessions.length === page.sessions.length ? page
    : { ...page, sessions, total: page.total === null ? null : Math.max(0, page.total - 1) };
}
