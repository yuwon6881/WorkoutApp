import type { Session } from '../types';

export type PreparedWorkout = { session: Session; startBy: string };
type StoredWorkout = PreparedWorkout & { accountId: string; savedAt: number; key: string };
const storageKey = 'workout-prepared-next-v1';

// The first element of the saved preparation key contains the server resource versions.
export function historyChanged(key: string, current?: string): boolean {
  if (!current) return false;
  try {
    const previous = JSON.parse(key)?.[0]?.history;
    return typeof previous === 'string' && previous !== current;
  } catch { return false; }
}

export function readPreparedWorkout(accountId: string, templateId: string): StoredWorkout | null {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as StoredWorkout | null;
    if (saved?.accountId === accountId && saved.session?.templateId === templateId &&
      saved.session.active && Array.isArray(saved.session.exercises) && Date.parse(saved.startBy) > Date.now()) return saved;
  } catch { /* The online start remains available. */ }
  return null;
}

export function savePreparedWorkout(accountId: string, key: string, workout: PreparedWorkout): void {
  try { localStorage.setItem(storageKey, JSON.stringify({ ...workout, accountId, key, savedAt: Date.now() })); }
  catch { /* A storage failure must not interrupt the online shell. */ }
}

export function clearPreparedWorkout(): void {
  try { localStorage.removeItem(storageKey); }
  catch { /* Storage can be unavailable. */ }
}
