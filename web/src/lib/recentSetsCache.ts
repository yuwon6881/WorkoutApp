import type { RecentExerciseSession } from '../types';

/// The last finished sessions of each exercise, kept for as long as the page is open (useRecentExerciseSets.ts).
/// Apart from the hook that reads them, so signing out can clear them without bringing its code.
export const recentCache = new Map<string, { sessions: RecentExerciseSession[]; fetchedAt: number }>();

export function clearRecentExerciseSetsCache(): void {
  recentCache.clear();
}
