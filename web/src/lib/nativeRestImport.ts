import type { SessionRest } from '../types';
import { ApiError, api } from './api';
import { commitNativeRestImport, readNativeRestActions, type NativeRestAction } from './platform';
import { extendedRestLength } from './restTimer';
import { toServerTime } from './serverClock';
import { getRecovery, writeRecoveryMutation, type WorkoutRecoveryRecord } from './workoutRecovery';
import { takeRemoteChanges } from './workoutLiveMerge';
export { recoveredRestState as committedRestState } from './recoveredRestState';

/** Project from durable recovery, never from the notification snapshot which already includes taps. */
export function projectNativeRestActions(baseline: WorkoutRecoveryRecord, actions: NativeRestAction[]) {
  if (baseline.conflict) throw new Error('Review this workout before recovering notification changes. They remain on this device.');
  const record = structuredClone(baseline);
  if (record.rest === undefined) record.rest = record.draft.rest ?? record.serverSession.rest;
  const importedIds: string[] = [];
  const supersededIds: string[] = [];
  const knownIds = new Set(record.operations.map(operation => operation.id));
  for (const action of actions) {
    if (action.accountId !== record.accountId || action.sessionId !== record.sessionId) continue;
    if (!action.id || !action.resultingGeneration || !Number.isFinite(action.atMs))
      throw new Error('Notification changes could not be recovered. They remain on this device.');
    if (importedIds.includes(action.id)) continue;
    importedIds.push(action.id);
    if (knownIds.has(action.id)) continue;
    if (record.rest === undefined && record.draft.active && !record.draft.finishedAt)
      throw new Error('The saved rest is not available yet. Notification changes remain on this device; reopen the workout to retry.');
    if (!record.draft.active || record.draft.finishedAt || record.serverSession.active === false || record.serverSession.finishedAt || record.operations.some(operation => operation.type === 'finish') ||
      !record.rest || record.rest.generation !== action.generation) {
      supersededIds.push(action.id);
      continue;
    }
    // The notification stamps its taps on the device's clock; saved rests are in server time.
    const occurredAt = new Date(toServerTime(action.atMs)).toISOString();
    record.operations.push({ id: action.id, type: 'rest', revision: null, createdAt: occurredAt,
      rest: { revision: record.serverSession.revision, action: action.kind, seconds: action.seconds,
        generation: action.resultingGeneration, occurredAt } });
    knownIds.add(action.id);
    record.rest = transitionRest(record.rest, action);
    record.updatedAt = new Date().toISOString();
  }
  return { record, importedIds, supersededIds };
}

/// True when a tap was made on a rest this page has not heard of. While the phone is locked the
/// native follow puts a rest the watch started into the notification but not into the page's
/// recovery, so such a tap is newer than the page, not stale.
export function unknownRestGenerations(baseline: WorkoutRecoveryRecord, actions: NativeRestAction[]): Set<string> {
  const rest = baseline.rest ?? baseline.draft.rest ?? baseline.serverSession.rest;
  const known = new Set(baseline.operations.map(operation => operation.id));
  const generations = new Set<string>(rest?.generation ? [rest.generation] : []);
  for (const action of actions) if (action.resultingGeneration) generations.add(action.resultingGeneration);
  return new Set(actions.filter(action => action.accountId === baseline.accountId && action.sessionId === baseline.sessionId &&
    !(action.id && known.has(action.id)) && !generations.has(action.generation)).map(action => action.generation));
}

/// Whether the notification holds a tap on this workout's rest that the page has not taken yet.
export async function hasNativeRestActions(accountId: string, sessionId: string): Promise<boolean> {
  return (await readNativeRestActions()).some(action => action.accountId === accountId && action.sessionId === sessionId);
}

/// `record` is the recovery copy when the server's was taken into it. `waiting` says a tap may still belong
/// to the rest the server holds, but that rest could not be read or taken yet: importing the tap now
/// would drop it as replaced and put this page's older rest over the one the notification is counting.
export type RestCatchUp = { record: WorkoutRecoveryRecord | null; waiting: boolean };

/// Before importing such a tap, takes the server's copy (and its rest) into recovery so the tap
/// lands on the rest it was made on rather than being dropped as replaced.
export async function catchUpRestForNativeActions(accountId: string, sessionId: string): Promise<RestCatchUp> {
  const settled: RestCatchUp = { record: null, waiting: false };
  const [actions, baseline] = await Promise.all([readNativeRestActions(), getRecovery(accountId)]);
  if (!baseline || baseline.sessionId !== sessionId || baseline.conflict) return settled;
  const unknown = unknownRestGenerations(baseline, actions);
  if (unknown.size === 0) return settled;
  try {
    const session = await api.getWorkout(sessionId);
    if (!session.active) return settled;
    const record = await takeRemoteChanges(accountId, session);
    return { record, waiting: !record && unknown.has(session.rest?.generation ?? '') };
  } catch (failure) {
    // A discarded workout has no rest left to wait for.
    return { record: null, waiting: !(failure instanceof ApiError && failure.status === 404) };
  }
}

function transitionRest(rest: SessionRest, action: NativeRestAction): SessionRest {
  const generation = action.resultingGeneration!;
  const idle: SessionRest = { generation, status: 'idle', deadlineUtc: null, pausedRemainingMs: null,
    durationMs: null, originDeviceId: null };
  if (action.kind === 'skip') return idle;
  const delta = action.seconds * 1000 * (action.kind === 'extend' ? 1 : -1);
  const length = (leftMs: number, before = rest.durationMs) => delta > 0 ? extendedRestLength(before, leftMs) : rest.durationMs;
  if (rest.status === 'paused') {
    const pausedRemainingMs = (rest.pausedRemainingMs ?? 0) + delta;
    return pausedRemainingMs > 0 ? { ...rest, generation, durationMs: length(pausedRemainingMs), pausedRemainingMs } : idle;
  }
  const deadline = Date.parse(rest.deadlineUtc ?? '');
  if (!Number.isFinite(deadline)) throw new Error('The saved rest needs review. Notification changes remain on this device.');
  const atMs = toServerTime(action.atMs);
  const next = (delta > 0 ? Math.max(atMs, deadline) : deadline) + delta;
  return next > atMs ? { ...rest, generation, durationMs: length(next - atMs, deadline > atMs ? rest.durationMs : null), deadlineUtc: new Date(next).toISOString() } : idle;
}

export async function importNativeRestActions(accountId: string, sessionId: string): Promise<WorkoutRecoveryRecord | null> {
  return writeRecoveryMutation(accountId, async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const actions = await readNativeRestActions();
      if (!actions.some(action => action.accountId === accountId && action.sessionId === sessionId)) return null;
      const baseline = await getRecovery(accountId);
      if (!baseline || baseline.sessionId !== sessionId)
        throw new Error('The workout is not available yet. Notification changes remain on this device; reopen the workout to retry.');
      const { record, importedIds } = projectNativeRestActions(baseline, actions);
      if (await commitNativeRestImport({ accountId, sessionId, expectedJson: JSON.stringify(baseline),
        recordJson: JSON.stringify(record), importedIds })) return record;
    }
    throw new Error('The workout changed while recovering notification actions. Reopen it to retry; the actions remain on this device.');
  });
}
