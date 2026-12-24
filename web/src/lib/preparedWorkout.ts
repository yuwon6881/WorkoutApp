import type { Session } from '../types';

export type PreparedWorkout = { session: Session; startBy: string };
type StoredWorkout = PreparedWorkout & { accountId: string; savedAt: number; key: string };
const storageKey = 'workout-prepared-next-v1';

/// Why a saved plan's targets no longer describe this account: they were planned for another gym's
/// weights, or before newer training. The key it was saved under holds the server's resource
/// versions first and the gym in use third; anything unknown on either side has not changed.
export function planOutdated(key: string, now: { gymId?: string; history?: string }): 'gym' | 'history' | null {
  try {
    const [versions, , gymId] = JSON.parse(key) as [{ history?: unknown } | null, unknown, unknown];
    if (typeof gymId === 'string' && now.gymId && gymId !== now.gymId) return 'gym';
    return typeof versions?.history === 'string' && now.history && versions.history !== now.history ? 'history' : null;
  } catch { return null; }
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
