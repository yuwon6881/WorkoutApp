import type { LoggedSet, Preferences, RestMutationInput, Session, SessionRest } from '../types';
import { collapseSetPatchPrefix, hasUnresolvedRecovery, reconcileSetPatchOperation, sameWorkoutEdits, sameWorkoutNonSetEdits } from './workoutRecoveryComparison';
import { getRecovery, setLastAccount } from './workoutRecoveryReads';
import { getRecoveryStorage } from './recoveryStorage';
import { discardStopwatch, type RunningStopwatch } from './setStopwatch';
import { storedProvenance, type FillProvenance, type StoredFillProvenance } from './fillProvenance';
import { withCarriedLoadGrids, withUpdatedLoadGrids } from './exerciseLoadGrid';
import { forgetAdoptions, noteAdoption, withAdoptedChanges } from './workoutLiveMerge';
import { applyFocusToRecord } from './workoutFocus';
import { hasPendingTimingOperations, writeRecoveryMutation } from './workoutRecoveryLock';
import { toDeviceTime } from './serverClock';

export { createRecoveryMutationSerializer, hasPendingTimingOperations, isStorageFailure, writeRecoveryMutation, type RecoveryLockManager } from './workoutRecoveryLock';
export { hasUnresolvedRecovery, reconcileSetPatchOperation, sameWorkoutEdits };
export { getRecovery, getLastRecovery, getLastAccountId, setLastAccount } from './workoutRecoveryReads';
export { adoptServerSession } from './workoutLiveMerge';
export { defaultDevicePreferences, loadDevicePreferences, saveDevicePreferences } from './workoutDevicePreferences';
export type { DevicePreferences } from './workoutDevicePreferences';

export type WorkoutOperation =
  | { id: string; type: 'save'; draft: Session; revision: number | null; createdAt: string }
  | { id: string; type: 'setPatch'; setId: string; patch: SetPatch; rest?: RestMutationInput | null; revision: number | null; createdAt: string }
  | { id: string; type: 'rest'; rest: RestMutationInput; expectedGeneration?: string | null; revision: number | null; createdAt: string }
  | { id: string; type: 'pause' | 'resume'; occurredAt: string; revision: number | null; createdAt: string }
  | { id: string; type: 'duration'; durationSeconds: number; occurredAt: string; revision: number | null; createdAt: string }
  | { id: string; type: 'finish'; finishedAt: string; planUpdate?: import('./finishPlanContract').FinishPlanUpdateInput; revision: number | null; createdAt: string };

export type SetPatch = Partial<Pick<LoggedSet, 'weightKg' | 'reps' | 'durationSeconds' | 'rpe' | 'rir' | 'done' | 'warmup' | 'resistanceMode'>>;

export type WorkoutRecoveryRecord = {
  schemaVersion: 1;
  accountId: string;
  displayName: string;
  sessionId: string;
  draft: Session;
  serverSession: Session;
  preferences: Preferences;
  activeIndex: number;
  activeExerciseUpdatedAt?: string | null;
  operations: WorkoutOperation[];
  conflict: boolean;
  /** The server has a prepared plan, but the device has not acknowledged session creation. */
  pendingStart?: boolean;
  unansweredStart?: string; // An online start still unanswered when the saved copy was started (unansweredStart.ts).
  updatedAt: string;
  rest?: SessionRest | null;
  /** Timed sets still counting, so a hold survives the app closing or crashing mid-set. */
  stopwatches?: Record<string, RunningStopwatch>;
  /** Who wrote each pending set's inputs (app fill, copied load, or the lifter), so a restart keeps the
   * difference between a value the app may move again and one the lifter typed. */
  fills?: StoredFillProvenance;
};

/// Returns the stored record so a caller can show it without reading it straight back.
export async function startRecovery(record: Omit<WorkoutRecoveryRecord, 'schemaVersion' | 'operations' | 'conflict' | 'updatedAt'>): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(record.accountId, async () => {
    const existing = await getRecovery(record.accountId);
    if (existing && (existing.sessionId !== record.sessionId || record.pendingStart) &&
      (hasUnresolvedRecovery(existing) || (record.pendingStart && existing.draft.active)))
      throw new Error('An earlier workout still has changes that need review. Resolve it before starting another workout.');
    const fullRecord: WorkoutRecoveryRecord = {
      ...record,
      schemaVersion: 1,
      operations: [],
      conflict: false,
      updatedAt: new Date().toISOString(),
      rest: record.rest ?? null
    };
    await putRecord(fullRecord);
    forgetAdoptions(record.sessionId);
    await setLastAccount(record.accountId);
    // Durable storage is advisory and the browser may take its time to answer; the record is
    // already written, so starting a workout does not wait for it.
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) void navigator.storage.persist().catch(() => undefined);
    // A copy, as a read would give: draft and serverSession must not share one object.
    return structuredClone(fullRecord);
  });
}

export async function acknowledgePreparedStart(accountId: string, saved: Session): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId, saved.id);
    record.pendingStart = false;
    record.draft = { ...record.draft, templateId: saved.templateId, programId: saved.programId };
    // A retry may return changes from another device. Keep the original baseline for rebase checks.
    await putRecord(record);
    return record;
  });
}

export async function refreshRecovery(accountId: string, displayName: string, serverSession: Session, preferences: Preferences): Promise<WorkoutRecoveryRecord | null> {
  return serializeWrite(accountId, async () => {
    const record = await getRecovery(accountId);
    if (!record || record.sessionId !== serverSession.id) return null;
    record.displayName = displayName;
    if (record.operations.length === 0) noteAdoption(record.serverSession, serverSession);
    record.serverSession = serverSession;
    record.preferences = preferences;
    if (serverSession.rest !== undefined && !record.operations.some(operation =>
      operation.type === 'rest' || (operation.type === 'setPatch' && operation.rest))) record.rest = serverSession.rest;
    // With nothing queued, this device holds no edit the server lacks, so the server's copy is the
    // workout, including sets another device logged since this one last synced.
    if (record.operations.length === 0 || sameWorkoutEdits(record.draft, serverSession)) {
      record.draft = serverSession;
      record.operations = record.operations.filter(operation => operation.type !== 'save');
    } else record.draft = withUpdatedLoadGrids(record.draft, serverSession);
    applyFocusToRecord(record, serverSession.activeExerciseId, serverSession.activeExerciseUpdatedAt);
    record.conflict = false;
    record.updatedAt = new Date().toISOString();
    await putRecord(record);
    return record;
  });
}

export async function reconcileDirectTiming(accountId: string, serverSession: Session, preferences: Preferences): Promise<WorkoutRecoveryRecord | null> {
  return serializeWrite(accountId, async () => {
    const record = await getRecovery(accountId);
    if (!record || record.sessionId !== serverSession.id) return null;
    if (record.operations.length > 0) {
      record.conflict = true;
      record.serverSession = serverSession;
      await putRecord(record);
      return record;
    }
    record.serverSession = serverSession;
    record.preferences = preferences;
    if (serverSession.rest !== undefined) record.rest = serverSession.rest;
    record.draft = {
      ...record.draft,
      revision: serverSession.revision,
      active: serverSession.active,
      finishedAt: serverSession.finishedAt,
      pausedAt: serverSession.pausedAt,
      pausedSeconds: serverSession.pausedSeconds
    };
    record.updatedAt = new Date().toISOString();
    await putRecord(record);
    return record;
  });
}

export async function enqueueSave(accountId: string, draft: Session, navigation: { activeIndex: number }): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId, draft.id);
    if (record.conflict) throw new Error('This workout changed on the server. Review both versions before saving.');
    draft = withAdoptedChanges(draft);
    record.draft = draft;
    record.activeIndex = navigation.activeIndex;
    record.updatedAt = new Date().toISOString();
    record.conflict = false;
    const tail = record.operations.at(-1);
    if (tail?.type === 'save' && tail.revision === null) tail.draft = draft;
    else record.operations.push({ id: crypto.randomUUID(), type: 'save', draft, revision: null, createdAt: record.updatedAt });
    await putRecord(record);
    return record;
  });
}

export async function enqueueSetEdits(
  accountId: string,
  draft: Session,
  navigation: { activeIndex: number },
  restMutation?: RestMutationInput | null,
  restState?: SessionRest | null,
  targetSetId?: string,
  expectedDraft?: Session
): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId, draft.id);
    if (record.conflict) throw new Error('This workout changed on the server. Review both versions before saving.');
    if (expectedDraft && (!sameWorkoutEdits(record.draft, expectedDraft) || record.operations.some(operation => operation.type === 'finish'))) {
      throw new Error('The workout changed before the notification could log the set. Check the set in the app.');
    }
    draft = withAdoptedChanges(draft);
    record.draft = draft;
    record.activeIndex = navigation.activeIndex;
    record.updatedAt = new Date().toISOString();
    record.conflict = false;
    if (restState !== undefined) record.rest = restState;
    // Set-only edits use PATCH, so a delayed client cannot replace unrelated server state. If a
    // note or exercise edit is also waiting in a draft, the full-save operation carries it too.
    const previousFullSave = [...record.operations].reverse().find((operation): operation is Extract<WorkoutOperation, { type: 'save' }> => operation.type === 'save');
    // What the server holds once the waiting full save lands. Against what it holds now, each later set
    // would queue every earlier one, and another full save, again.
    const expectedServer = previousFullSave?.draft ?? record.serverSession;
    const needsFullSave = !sameWorkoutNonSetEdits(expectedServer, draft);
    const canPatchRestTarget = restMutation && targetSetId && expectedServer.exercises.some(exercise => exercise.sets.some(set => set.id === targetSetId));
    if (needsFullSave && !canPatchRestTarget) {
      const tail = record.operations.at(-1);
      if (tail?.type === 'save' && tail.revision === null) tail.draft = draft;
      else record.operations.push({ id: crypto.randomUUID(), type: 'save', draft, revision: null, createdAt: record.updatedAt });
      if (restMutation) {
        record.operations.push({ id: crypto.randomUUID(), type: 'rest', rest: restMutation, revision: null, createdAt: record.updatedAt });
      }
      await putRecord(record);
      return record;
    }

    const baselineSets = new Map(expectedServer.exercises.flatMap(exercise => exercise.sets.map(set => [set.id, set] as const)));
    for (const exercise of draft.exercises) {
      for (const set of exercise.sets) {
        const baseline = baselineSets.get(set.id);
        if (!baseline) continue;
        const patch: SetPatch = {
          weightKg: set.weightKg, reps: set.reps, durationSeconds: set.durationSeconds ?? null, rpe: set.rpe, rir: set.rir ?? null, done: set.done,
          warmup: set.warmup, resistanceMode: set.resistanceMode
        };
        const baselinePatch: SetPatch = {
          weightKg: baseline.weightKg, reps: baseline.reps, durationSeconds: baseline.durationSeconds ?? null, rpe: baseline.rpe, rir: baseline.rir ?? null, done: baseline.done,
          warmup: baseline.warmup, resistanceMode: baseline.resistanceMode
        };
        reconcileSetPatchOperation(record.operations, set.id, patch, baselinePatch, record.updatedAt);
      }
    }
    if (restMutation) {
      const target = [...record.operations].reverse().find(operation => operation.type === 'setPatch' && operation.setId === targetSetId);
      const alreadyAttached = target?.type === 'setPatch' && JSON.stringify(target.rest) === JSON.stringify(restMutation);
      if (alreadyAttached) {
        // Repeating an already-queued intent must keep its original mutation identity.
      } else if (target?.type === 'setPatch' && target.revision === null && !target.rest) {
        target.rest = restMutation;
      } else {
        // A bound request is immutable; a new intent needs its own identity even if the set
        // values are identical. Keep the rest and set together across an uncertain response.
        const set = draft.exercises.flatMap(exercise => exercise.sets).find(set => set.id === targetSetId);
        if (set && canPatchRestTarget) {
          const { weightKg, reps, durationSeconds, rpe, rir, done, warmup, resistanceMode } = set;
          record.operations.push({ id: crypto.randomUUID(), type: 'setPatch', setId: set.id,
            patch: { weightKg, reps, durationSeconds: durationSeconds ?? null, rpe, rir: rir ?? null, done, warmup, resistanceMode },
            rest: restMutation, revision: null, createdAt: record.updatedAt });
        } else record.operations.push({ id: crypto.randomUUID(), type: 'rest', rest: restMutation, revision: null, createdAt: record.updatedAt });
      }
    }
    // When a note is also pending, commit set/rest first rather than logging through a full
    // save ahead of the atomic patch. Do not coalesce this save into an earlier operation.
    if (needsFullSave) record.operations.push({ id: crypto.randomUUID(), type: 'save', draft, revision: null, createdAt: record.updatedAt });
    await putRecord(record);
    return record;
  });
}

export async function enqueueRest(
  accountId: string,
  sessionId: string,
  restMutation: RestMutationInput,
  draft?: Session,
  restState?: SessionRest | null
): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId, sessionId);
    if (record.conflict) throw new Error('This workout changed on the server. Review both versions before saving.');
    if (draft) record.draft = withAdoptedChanges(draft);
    if (restState !== undefined) record.rest = restState;
    record.updatedAt = new Date().toISOString();
    record.conflict = false;
    record.operations.push({ id: crypto.randomUUID(), type: 'rest', rest: restMutation, revision: null, createdAt: record.updatedAt });
    await putRecord(record);
    return record;
  });
}

export async function persistDraftOnly(accountId: string, draft: Session, navigation: { activeIndex: number }): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId, draft.id);
    draft = withAdoptedChanges(draft);
    record.draft = draft;
    record.activeIndex = navigation.activeIndex;
    record.updatedAt = new Date().toISOString();
    await putRecord(record);
    return record;
  });
}

export async function saveNavigation(accountId: string, sessionId: string, navigation: { activeIndex: number; activeExerciseUpdatedAt?: string | null }): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId, sessionId);
    record.activeIndex = navigation.activeIndex;
    if (navigation.activeExerciseUpdatedAt !== undefined) record.activeExerciseUpdatedAt = navigation.activeExerciseUpdatedAt;
    record.updatedAt = new Date().toISOString();
    await putRecord(record);
    return record;
  });
}

export async function enqueueTiming(accountId: string, type: 'pause' | 'resume', occurredAt: string, draft: Session): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId, draft.id);
    if (record.conflict) throw new Error('This workout changed on another device. Review both versions before saving.');
    record.draft = withAdoptedChanges(draft);
    const now = toDeviceTime(Date.parse(occurredAt));
    record.stopwatches = Object.fromEntries(Object.entries(record.stopwatches ?? {}).map(([id, timer]) => {
      if (type === 'pause' && timer.pausedAtMs === undefined) return [id, { ...timer, pausedAtMs: now }];
      if (type === 'resume' && timer.pausedAtMs !== undefined) {
        const next = { ...timer, startedAtMs: timer.startedAtMs + Math.max(0, now - timer.pausedAtMs) };
        delete next.pausedAtMs;
        return [id, next];
      }
      return [id, timer];
    }));
    record.updatedAt = new Date().toISOString();
    record.operations.push({ id: crypto.randomUUID(), type, occurredAt, revision: null, createdAt: record.updatedAt });
    await putRecord(record);
    return record;
  });
}

export async function enqueueDuration(accountId: string, durationSeconds: number, occurredAt: string, draft: Session): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId, draft.id);
    if (record.conflict) throw new Error('This workout changed on another device. Review both versions before saving.');
    record.draft = withAdoptedChanges(draft);
    record.updatedAt = new Date().toISOString();
    record.operations.push({ id: crypto.randomUUID(), type: 'duration', durationSeconds, occurredAt, revision: null, createdAt: record.updatedAt });
    await putRecord(record);
    return record;
  });
}

export async function enqueueFinish(accountId: string, finishedAt: string, draft: Session, planUpdate?: import('./finishPlanContract').FinishPlanUpdateInput): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId, draft.id);
    if (record.conflict) throw new Error('This workout changed on another device. Review both versions before saving.');
    record.draft = withAdoptedChanges(draft);
    record.stopwatches = {};
    record.updatedAt = new Date().toISOString();
    record.operations.push({ id: crypto.randomUUID(), type: 'finish', finishedAt, ...(planUpdate ? { planUpdate } : {}), revision: null, createdAt: record.updatedAt });
    await putRecord(record);
    return record;
  });
}

export async function bindOperation(accountId: string, operationId: string, revision: number, expectedGeneration?: string | null): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId);
    const operation = record.operations.find(item => item.id === operationId);
    if (!operation) throw new Error('The pending workout change is no longer available.');
    if (operation.revision === null) {
      operation.revision = revision;
      if (operation.type === 'rest' && expectedGeneration !== undefined) operation.expectedGeneration = expectedGeneration;
    }
    await putRecord(record);
    return record;
  });
}

export async function acknowledgeOperation(accountId: string, operationId: string, saved: Session): Promise<WorkoutRecoveryRecord | null> {
  return serializeWrite(accountId, async () => {
    const record = await getRecovery(accountId);
    if (!record || record.sessionId !== saved.id) return null;
    record.operations = record.operations.filter(item => item.id !== operationId);
    record.serverSession = withCarriedLoadGrids(saved, record.serverSession);
    record.conflict = false;
    if (record.operations.length === 0) {
      // Adopt server-authoritative timing fields so rounding or timestamp formatting differences
      // never leave hasUnresolvedRecovery stuck true after the queue drains.
      const timingAligned = {
        ...record.draft,
        startedAt: saved.startedAt,
        pausedAt: saved.pausedAt,
        pausedSeconds: saved.pausedSeconds
      };
      if (sameWorkoutEdits(timingAligned, saved)) record.draft = withCarriedLoadGrids(saved, record.draft);
    }
    record.updatedAt = new Date().toISOString();
    await putRecord(record);
    return record;
  });
}

export async function setConflict(accountId: string, conflict: boolean, serverSession?: Session): Promise<WorkoutRecoveryRecord | null> {
  return serializeWrite(accountId, async () => {
    const record = await getRecovery(accountId);
    if (!record) return null;
    if (serverSession) record.serverSession = serverSession;
    record.conflict = conflict;
    await putRecord(record);
    return record;
  });
}

/// Removes the account's device copy. Given a session, it removes the copy only when it belongs to
/// that workout, so ending a workout opened elsewhere never erases a log made on this device.
export async function clearRecovery(accountId: string, sessionId?: string): Promise<boolean> {
  return removeRecovery(accountId, record => !sessionId || record.sessionId === sessionId);
}

/// Lets go of a workout another device ended, unless something logged here is still waiting to be sent.
/// The check shares the delete's turn in the write queue, so an edit made in between is never erased.
export async function clearSettledRecovery(accountId: string, sessionId: string): Promise<boolean> {
  return removeRecovery(accountId, record => record.sessionId === sessionId && record.operations.length === 0);
}

async function removeRecovery(accountId: string, removable: (record: WorkoutRecoveryRecord) => boolean): Promise<boolean> {
  return serializeWrite(accountId, async () => {
    const record = await getRecovery(accountId);
    if (record && !removable(record)) return false;
    await getRecoveryStorage().delete(accountId);
    for (const exercise of record?.draft.exercises ?? [])
      for (const set of exercise.sets) discardStopwatch(set.id);
    return true;
  });
}

export async function useServerWorkout(accountId: string, serverSession: Session): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId);
    record.draft = serverSession;
    record.serverSession = serverSession;
    record.operations = [];
    record.conflict = false;
    record.updatedAt = new Date().toISOString();
    await putRecord(record);
    return record;
  });
}

export async function keepLocalWorkout(accountId: string, serverSession: Session): Promise<WorkoutRecoveryRecord> {
  return serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId);
    if (hasPendingTimingOperations(record))
      throw new Error('Pause timing changed during this conflict and cannot be safely merged. Your on-device workout is preserved; use the server copy to continue.');
    record.serverSession = serverSession;
    const pendingFinish = record.operations.find((operation): operation is Extract<WorkoutOperation, { type: 'finish' }> => operation.type === 'finish');
    record.operations = [];
    record.conflict = false;
    record.draft = { ...record.draft, pausedAt: serverSession.pausedAt ?? null, pausedSeconds: serverSession.pausedSeconds ?? 0 };
    record.updatedAt = new Date().toISOString();
    if (!sameWorkoutEdits(record.draft, serverSession))
      record.operations.push({ id: crypto.randomUUID(), type: 'save', draft: record.draft, revision: null, createdAt: record.updatedAt });
    if (pendingFinish) record.operations.push({ ...pendingFinish, revision: null });
    await putRecord(record);
    return record;
  });
}

const localLocks = new Map<string, Promise<void>>();

export async function withRecoveryLock<T>(accountId: string, sessionId: string, action: () => Promise<T>): Promise<T> {
  const name = `workout-recovery:${accountId}:${sessionId}`;
  const locks = (navigator as Navigator & { locks?: { request<TValue>(name: string, options: { mode: 'exclusive' }, callback: () => Promise<TValue>): Promise<TValue> } }).locks;
  if (locks) return locks.request(name, { mode: 'exclusive' }, action);
  const prior = localLocks.get(name) ?? Promise.resolve();
  let unlock!: () => void;
  const current = new Promise<void>(resolve => { unlock = resolve; });
  const next = prior.then(() => current);
  localLocks.set(name, next);
  await prior;
  try { return await action(); }
  finally { unlock(); if (localLocks.get(name) === next) localLocks.delete(name); }
}

async function requireRecovery(accountId: string, sessionId?: string): Promise<WorkoutRecoveryRecord> {
  const record = await getRecovery(accountId);
  if (!record || (sessionId && record.sessionId !== sessionId)) throw new Error('The active workout is not saved on this device yet.');
  return record;
}

async function putRecord(record: WorkoutRecoveryRecord): Promise<void> {
  await getRecoveryStorage().put(record);
}

function serializeWrite<T>(key: string, operation: () => Promise<T>): Promise<T> {
  return writeRecoveryMutation(key, operation);
}

/// Keeps the running timed-set stopwatches with the workout. Only this session's sets are kept.
export async function saveStopwatches(accountId: string, sessionId: string, stopwatches: Record<string, RunningStopwatch>): Promise<void> {
  await serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId, sessionId);
    const setIds = new Set(record.draft.exercises.flatMap(exercise => exercise.sets.map(set => set.id)));
    const kept = Object.fromEntries(Object.entries(stopwatches).filter(([setId]) => setIds.has(setId)));
    if (JSON.stringify(kept) === JSON.stringify(record.stopwatches ?? {})) return;
    record.stopwatches = kept;
    await putRecord(record);
  });
}

/// Keeps the logger's fill provenance with the workout. Only this session's sets are kept.
export async function saveFillProvenance(accountId: string, sessionId: string, log: FillProvenance): Promise<void> {
  await serializeWrite(accountId, async () => {
    const record = await requireRecovery(accountId, sessionId);
    const fills = storedProvenance(log, new Set(record.draft.exercises.flatMap(exercise => exercise.sets.map(set => set.id))));
    if (JSON.stringify(fills) === JSON.stringify(record.fills ?? emptyStored)) return;
    record.fills = fills;
    await putRecord(record);
  });
}

const emptyStored = { filled: {}, copied: {}, manual: {} };

export async function collapseRejectedSetPatch(accountId: string, sessionId: string, operationId: string): Promise<WorkoutRecoveryRecord | null> {
  return serializeWrite(accountId, async () => {
    const record = await getRecovery(accountId);
    if (!record || record.sessionId !== sessionId || record.operations[0]?.id !== operationId || record.operations[0].type !== 'setPatch') return null;
    record.updatedAt = new Date().toISOString();
    record.operations = collapseSetPatchPrefix(record.operations, record.draft, record.updatedAt);
    await putRecord(record); return record;
  });
}
