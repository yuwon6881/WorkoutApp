import type { Bootstrap, ShellBootstrap } from '../types';

// The last launch summary the server sent, kept so a cold start (the first open of the day, after
// Android has closed the app) shows the Overview at once instead of waiting for the API and its
// database to wake. The live launch read always follows and replaces it.
//
// It holds only the compact launch summary: account, preferences, the active slot's summary and the
// next workout. No session, history or program days are kept. While a workout is open the summary is
// set aside under its own key: an Overview from before the workout would offer Start instead of
// Resume, so it is shown only together with the open workout the recovery store holds. An earlier
// build does not know that key and keeps waiting for the server. One account at a time; sign-out
// removes both.
const storageKey = 'workout-launch-snapshot';
const openWorkoutKey = 'workout-launch-snapshot-open';
const schemaVersion = 1;
// A summary this old is more likely to mislead than help; the skeleton is shown instead.
const maxAgeMs = 14 * 24 * 60 * 60 * 1000;

type StoredSnapshot = {
  schema: number;
  // The build that wrote it. Informational: a release changes the build every time, and a summary
  // from the previous release is exactly what the first launch after an update needs. A shape
  // change must bump `schemaVersion` instead.
  appVersion: string;
  savedAt: number;
  // An earlier build that reads this copy after a rollback still expects the import list.
  shell: ShellBootstrap & { imports: [] };
};

function currentAppVersion(): string {
  return typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'unknown';
}

/** The device copy of the last launch summary, when it was written by this build recently. */
export function readLaunchSnapshot(now = Date.now()): ShellBootstrap | null {
  return readSummary(storageKey, now);
}

/** The summary set aside for a workout still on this device, so the rest of the app opens around it. */
export function readOpenWorkoutSnapshot(accountId: string, now = Date.now()): ShellBootstrap | null {
  const shell = readSummary(openWorkoutKey, now);
  return shell?.account.id === accountId ? shell : null;
}

function readSummary(key: string, now: number): ShellBootstrap | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<StoredSnapshot>;
    if (stored.schema !== schemaVersion) return null;
    if (typeof stored.savedAt !== 'number' || now - stored.savedAt > maxAgeMs || stored.savedAt > now) return null;
    if (!stored.shell?.account?.id || !stored.shell.preferences || !stored.shell.navigationCounts) return null;
    return stored.shell;
  } catch {
    // Unavailable storage or an unreadable value: the app waits for the server, as it always could.
    return null;
  }
}

/** Keeps the launch summary for the next cold start, leaving out what other stores own. */
export function saveLaunchSnapshot(shell: ShellBootstrap, now = Date.now(), appVersion = currentAppVersion()): void {
  const stored: StoredSnapshot = {
    schema: schemaVersion,
    appVersion,
    savedAt: now,
    shell: { ...shell, activeWorkout: null, planReviews: undefined, imports: [] }
  };
  clearLaunchSnapshot();
  try {
    localStorage.setItem(shell.activeWorkout ? openWorkoutKey : storageKey, JSON.stringify(stored));
  } catch {
    // A full or disabled store only means the next cold start waits for the server.
  }
}

/** A workout opened: its summary no longer stands on its own, and is kept only to be shown with it. */
export function setAsideLaunchSnapshot(): void {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored === null) return;
    localStorage.removeItem(storageKey);
    localStorage.setItem(openWorkoutKey, stored);
  } catch {
    // Without the copy, a cold start shows the saved workout on its own.
  }
}

/** Whether this device last had a workout open, known before the saved copy of it can be read. */
export function workoutWasOpen(): boolean {
  try { return localStorage.getItem(openWorkoutKey) !== null; } catch { return false; }
}

export function clearLaunchSnapshot(): void {
  try {
    localStorage.removeItem(storageKey);
    localStorage.removeItem(openWorkoutKey);
  } catch {
    // Nothing could have been saved when storage is unavailable.
  }
}

/**
 * Re-saves the launch summary from in-memory app data once an active workout ends so a cold start
 * after closing the app right at finish does not fall back to the full-page skeleton.
 */
export function saveLaunchSnapshotFromBootstrap(
  data: Bootstrap | null,
  now = Date.now(),
  appVersion = currentAppVersion()
): void {
  if (!data?.account?.id || !data.preferences || !data.navigationCounts || data.activeWorkout?.active) return;
  saveLaunchSnapshot({
    account: data.account,
    preferences: data.preferences,
    activeWorkout: null,
    activeProgram: data.activeProgram,
    resourceVersions: data.resourceVersions,
    gym: data.gym,
    workoutHero: data.workoutHero,
    nextWorkout: data.nextWorkout ?? null,
    navigationCounts: data.navigationCounts
  }, now, appVersion);
}
