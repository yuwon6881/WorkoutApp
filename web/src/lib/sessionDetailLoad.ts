import type { Session, WorkoutActivityItem } from '../types';
import { api, ApiError } from './api';
import { viewReadCache } from './viewReadCache';

/// A press on a history row starts the read before the tap completes, and the summary that opens
/// on the tap picks up the same request. Finished sessions are also stored in the account-scoped
/// persistent read cache: a copy at the revision the list names opens at once, and any copy opens
/// while the device is offline. Online, a caller that cannot name the revision reads the server.
const KEEP_MS = 60_000;
const LIMIT = 8;
const reads = new Map<string, { at: number; promise: Promise<Session> }>();
let activeAccountId: string | null = null;

type DetailOptions = { accountId?: string | null; revision?: number };

function cacheKey(accountId: string, id: string): string {
  return `${accountId}:session:${id}`;
}

function deviceOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/// Only a failure to reach the server falls back to the device copy; a refusal (a deleted workout,
/// a signed-out session) must not show what the server no longer serves.
function unreachable(failure: unknown): boolean {
  return failure instanceof ApiError ? failure.offline : failure instanceof TypeError;
}

export function setSessionDetailAccount(accountId: string | null): void {
  if (activeAccountId !== accountId) {
    reads.clear();
    activeAccountId = accountId;
  }
}

export function cacheSessionDetail(session: Session, accountId = activeAccountId): void {
  if (!accountId || session.active || session.exercises.length === 0) return;
  viewReadCache.set(cacheKey(accountId, session.id), session.revision ?? 1, session);
}

/** The device copy of a finished session; with a revision, only a copy at that revision. */
export function readCachedSessionDetail(id: string, { accountId = activeAccountId, revision }: DetailOptions = {}): Session | null {
  if (!accountId) return null;
  const cached = viewReadCache.getStale<Session>(cacheKey(accountId, id));
  if (!cached || cached.active || cached.exercises.length === 0) return null;
  return revision === undefined || cached.revision === revision ? cached : null;
}

/** A device copy usable right now: the named revision, or any copy while offline. */
export function usableCachedSessionDetail(id: string, options: DetailOptions = {}): Session | null {
  if (options.revision !== undefined) {
    const exact = readCachedSessionDetail(id, options);
    if (exact) return exact;
  }
  return deviceOffline() ? readCachedSessionDetail(id, { accountId: options.accountId }) : null;
}

export function loadSessionDetail(id: string, options: DetailOptions = {}): Promise<Session> {
  const accountId = options.accountId === undefined ? activeAccountId : options.accountId;
  const usable = usableCachedSessionDetail(id, { accountId, revision: options.revision });
  if (usable) return Promise.resolve(usable);

  const now = Date.now();
  const existing = reads.get(id);
  if (existing && now - existing.at < KEEP_MS) return existing.promise;

  const promise = api.getWorkout(id).then(session => {
    if (accountId && accountId === activeAccountId) cacheSessionDetail(session, accountId);
    return session;
  }, failure => {
    const stale = unreachable(failure) ? readCachedSessionDetail(id, { accountId }) : null;
    if (stale) return stale;
    throw failure;
  });
  reads.set(id, { at: now, promise });
  promise.catch(() => { if (reads.get(id)?.promise === promise) reads.delete(id); });
  while (reads.size > LIMIT) reads.delete(reads.keys().next().value!);
  return promise;
}

/// Starts the read without waiting on it; a failure is reported when the summary asks for it.
export function prefetchSessionDetail(id: string, revision?: number): void {
  loadSessionDetail(id, { revision }).catch(() => undefined);
}

export function forgetSessionDetail(id?: string): void {
  if (id) {
    reads.delete(id);
    if (activeAccountId) viewReadCache.delete(cacheKey(activeAccountId, id));
  } else {
    reads.clear();
  }
}

/// History lists carry summary rows; their exercises and sets arrive with the full session.
export const isSessionSummary = (session: Session): boolean =>
  !session.active && (session.outline === true || session.exercises.length === 0 && session.completedSets > 0);

/// A calendar day knows its workout's name and date. They open the summary on the tap; its figures,
/// muscles and exercises wait together for the workout itself.
export function sessionOutline(item: WorkoutActivityItem): Session {
  const day = new Date(`${item.date}T12:00:00`).toISOString();
  return {
    id: item.id, name: item.name, startedAt: day, finishedAt: day, outline: true, active: false, revision: 0,
    templateId: null, programId: null, note: '', exercises: [], volumeKg: null, completedSets: 0, warmupSets: 0
  };
}
