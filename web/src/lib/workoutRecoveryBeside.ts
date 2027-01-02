import { storedProvenance, type FillProvenance, type StoredFillProvenance } from './fillProvenance';
import { getRecoveryStorage } from './recoveryStorage';
import type { RunningStopwatch } from './setStopwatch';
import type { WorkoutRecoveryRecord } from './workoutRecovery';
import { writeRecoveryMutation } from './workoutRecoveryLock';
import { getRecovery } from './workoutRecoveryReads';

/// What the device copy keeps beside the workout itself: who wrote each value, and the timed sets still
/// counting. Every set edit changes the first of these, and logging a hold both, so they travel in that
/// edit's own write; a second write behind the same lock would hold up the next tick, and a crash between
/// the two would lose the hold.
const EMPTY_FILLS = JSON.stringify({ filled: {}, copied: {}, manual: {} });
const logs = new Map<string, () => FillProvenance | null>();
const clocks = new Map<string, () => Record<string, RunningStopwatch>>();
/// The last copy of each that was asked to be kept, so asking again for the same one costs nothing.
const asked = new Map<string, { fills?: string; stopwatches?: string }>();

const askedFor = (sessionId: string) => {
  const known = asked.get(sessionId);
  if (known) return known;
  // One workout is open at a time; what was known of an earlier one is of no more use.
  asked.clear();
  const fresh = {};
  asked.set(sessionId, fresh);
  return fresh as { fills?: string; stopwatches?: string };
};

const setIdsOf = (record: WorkoutRecoveryRecord) => new Set(record.draft.exercises.flatMap(exercise => exercise.sets.map(set => set.id)));

/// The open workout's own log, read whenever its device copy is next written.
export function keepFillsWithEdits(sessionId: string, log: () => FillProvenance | null): () => void {
  logs.set(sessionId, log);
  return () => { if (logs.get(sessionId) === log) logs.delete(sessionId); };
}

/// The same for the timed sets still counting.
export function keepStopwatchesWithEdits(sessionId: string, running: () => Record<string, RunningStopwatch>): () => void {
  clocks.set(sessionId, running);
  return () => { if (clocks.get(sessionId) === running) clocks.delete(sessionId); };
}

/// Puts the open workout's log and running clocks into a record about to be written.
export function carryBeside(record: WorkoutRecoveryRecord): void {
  const log = logs.get(record.sessionId)?.();
  if (log) setFills(record, storedProvenance(log, setIdsOf(record)));
  const running = clocks.get(record.sessionId)?.();
  if (running) setStopwatches(record, running);
}

function setStopwatches(record: WorkoutRecoveryRecord, running: Record<string, RunningStopwatch>): boolean {
  const setIds = setIdsOf(record);
  const kept = Object.fromEntries(Object.entries(running).filter(([setId]) => setIds.has(setId)));
  if (JSON.stringify(kept) === JSON.stringify(record.stopwatches ?? {})) return false;
  record.stopwatches = kept;
  return true;
}

function setFills(record: WorkoutRecoveryRecord, fills: StoredFillProvenance): boolean {
  const text = JSON.stringify(fills);
  askedFor(record.sessionId).fills = text;
  if (text === (record.fills ? JSON.stringify(record.fills) : EMPTY_FILLS)) return false;
  record.fills = fills;
  return true;
}

async function updateBeside(accountId: string, sessionId: string, update: (record: WorkoutRecoveryRecord) => boolean): Promise<void> {
  await writeRecoveryMutation(accountId, async () => {
    const record = await getRecovery(accountId);
    if (!record || record.sessionId !== sessionId) throw new Error('The active workout is not saved on this device yet.');
    if (update(record)) await getRecoveryStorage().put(record);
  });
}

/// Keeps the logger's fill provenance with the workout when no edit has carried it. Only this session's sets are kept.
export async function saveFillProvenance(accountId: string, sessionId: string, log: FillProvenance, setIds: Set<string>): Promise<void> {
  if (askedFor(sessionId).fills === JSON.stringify(storedProvenance(log, setIds))) return;
  await updateBeside(accountId, sessionId, record => setFills(record, storedProvenance(log, setIdsOf(record))));
}

/// Keeps the running timed-set stopwatches with the workout. Only this session's sets are kept.
export async function saveStopwatches(accountId: string, sessionId: string, stopwatches: Record<string, RunningStopwatch>): Promise<void> {
  const text = JSON.stringify(stopwatches);
  const known = askedFor(sessionId);
  if (known.stopwatches === text) return;
  known.stopwatches = text;
  try {
    await updateBeside(accountId, sessionId, record => setStopwatches(record, stopwatches));
  } catch (failure) {
    if (known.stopwatches === text) forgetKept(sessionId);
    throw failure;
  }
}

/// The copy was changed some other way (a pause moves every running hold, a finish ends them, a new copy has
/// neither), so the next one asked for is written whatever was asked before.
export function forgetKept(sessionId: string): void {
  asked.delete(sessionId);
}
