import type { LoggedSet, Session } from '../types';
import type { WorkoutOperation, WorkoutRecoveryRecord } from './workoutRecovery';
import { withCarriedLoadGrids } from './exerciseLoadGrid';
import { getRecoveryStorage } from './recoveryStorage';
import { canRebaseRestOperation, findSetInSession, sameSetContent, sameWorkoutNonSetEdits } from './workoutRecoveryComparison';
import { writeRecoveryMutation } from './workoutRecoveryLock';

/// A server copy that replaced `base` because another device (the watch) changed the workout.
/// `ownSetId` is the set this device had just sent, which is never that device's change.
type Adoption = { base: Session; remote: Session; ownSetId?: string };

// The page keeps its draft in memory, so what a draft has not seen yet only needs to live there too.
const adoptions = new Map<string, Adoption[]>();
const MAX_ADOPTIONS = 8;

export function noteAdoption(base: Session, remote: Session, ownSetId?: string): void {
  if (base.id !== remote.id || remote.revision <= base.revision) return;
  adoptions.set(remote.id, [...(adoptions.get(remote.id) ?? []), { base, remote, ownSetId }].slice(-MAX_ADOPTIONS));
}

/// A workout this device starts holding afresh has seen everything in its first copy.
export function forgetAdoptions(sessionId: string): void {
  adoptions.delete(sessionId);
}

/// Brings a draft built before another device's change up to date with it. Without this, an edit
/// made in the instant between adopting a watch's set and showing it would send that set back as
/// not logged. Returns the same object when the draft has already seen every change.
export function withAdoptedChanges(draft: Session): Session {
  const unseen = (adoptions.get(draft.id) ?? []).filter(item => item.remote.revision > draft.revision);
  return unseen.reduce((current, item) => mergeRemoteChanges(current, item.base, item.remote, item.ownSetId), draft);
}

/// A set logged elsewhere outranks inputs still waiting here: they were only ever a suggestion or
/// an unfinished entry for a set that is now done.
function loggedElsewhere(local: LoggedSet, base: LoggedSet, remote: LoggedSet): boolean {
  return remote.done && !base.done && !local.done;
}

/// Three-way merge: what only the other device changed is taken, what this device changed is kept.
export function mergeRemoteChanges(draft: Session, base: Session, remote: Session, ownSetId?: string): Session {
  if (draft.id !== remote.id) return draft;
  const exercises = draft.exercises.map(exercise => {
    const before = base.exercises.find(item => item.id === exercise.id);
    const after = remote.exercises.find(item => item.id === exercise.id);
    if (!before || !after) return exercise;
    const sets = exercise.sets.map(set => {
      const baseSet = before.sets.find(item => item.id === set.id);
      const remoteSet = after.sets.find(item => item.id === set.id);
      if (!baseSet || !remoteSet || set.id === ownSetId || sameSetContent(baseSet, remoteSet)) return set;
      return sameSetContent(set, baseSet) || loggedElsewhere(set, baseSet, remoteSet) ? remoteSet : set;
    });
    return { ...exercise, sets, note: exercise.note === before.note ? after.note : exercise.note };
  });
  const timing = sameTiming(draft, base)
    ? { startedAt: remote.startedAt, pausedAt: remote.pausedAt, pausedSeconds: remote.pausedSeconds } : {};
  return { ...draft, ...timing, exercises, note: draft.note === base.note ? remote.note : draft.note, revision: remote.revision };
}

function sameInstant(left: string | null | undefined, right: string | null | undefined): boolean {
  return left && right ? Date.parse(left) === Date.parse(right) : (left ?? null) === (right ?? null);
}

function sameTiming(left: Session, right: Session): boolean {
  return sameInstant(left.startedAt, right.startedAt) && sameInstant(left.pausedAt, right.pausedAt) &&
    (left.pausedSeconds ?? 0) === (right.pausedSeconds ?? 0);
}

/// A queued edit that another device has made pointless: unfinished inputs for a set it logged, a
/// pause or resume it already made, or a change to a rest it has since replaced.
function superseded(operation: WorkoutOperation, record: WorkoutRecoveryRecord, remote: Session): boolean {
  const wasPaused = Boolean(record.serverSession.pausedAt);
  if (operation.type === 'pause') return !wasPaused && Boolean(remote.pausedAt);
  if (operation.type === 'resume') return wasPaused && !remote.pausedAt;
  if (operation.type === 'rest') return !canRebaseRestOperation(remote, record.serverSession, operation.rest);
  if (operation.type !== 'setPatch' || operation.rest || operation.patch.done) return false;
  const local = findSetInSession(record.draft, operation.setId);
  const base = findSetInSession(record.serverSession, operation.setId);
  const other = findSetInSession(remote, operation.setId);
  return Boolean(local && base && other && loggedElsewhere(local, base, other));
}

/// True when everything waiting here can follow the other device's change without either losing
/// work. The same set logged with different values, a changed exercise list, a full save and a
/// finish still go to the lifter for review.
export function canFollowRemote(record: WorkoutRecoveryRecord, remote: Session): boolean {
  const base = record.serverSession;
  if (!remote.active || !sameWorkoutNonSetEdits(base, remote)) return false;
  return record.operations.every(operation => {
    if (superseded(operation, record, remote)) return true;
    switch (operation.type) {
      case 'save': case 'finish': return false;
      case 'rest': return true;
      case 'setPatch': {
        const other = findSetInSession(remote, operation.setId);
        const before = findSetInSession(base, operation.setId);
        if (!other || !before) return false;
        // Until a set is logged its values are only a suggestion; logging it here settles them.
        return sameSetContent(other, before) || (!other.done && !before.done) ||
          sameSetContent(other, findSetInSession(record.draft, operation.setId));
      }
      default: return sameTiming(base, remote);
    }
  });
}

/// Moves this device's queued edits onto a server copy another device changed. Returns null when
/// the two need a review. The refused request was never applied, so it keeps its identity.
export async function followRemote(accountId: string, held: WorkoutRecoveryRecord, remote: Session): Promise<WorkoutRecoveryRecord | null> {
  if (!canFollowRemote(held, remote)) return null;
  return writeRecoveryMutation(accountId, async () => {
    const record = await getRecoveryStorage().get(accountId);
    if (!record || record.sessionId !== remote.id || !canFollowRemote(record, remote)) return null;
    record.operations = record.operations.filter(operation => !superseded(operation, record, remote))
      .map(operation => ({ ...operation, revision: null }) as WorkoutOperation);
    await adoptInto(record, record.serverSession, remote);
    return record;
  });
}

/// True when this device has sent everything it logged, so the newer copy can be taken in around
/// whatever is still being typed. A logged set the server never received needs a review instead.
function canTakeRemote(record: WorkoutRecoveryRecord, remote: Session): boolean {
  const base = record.serverSession;
  if (record.conflict || record.operations.length > 0 || !remote.active || !sameWorkoutNonSetEdits(base, remote)
    || !sameWorkoutNonSetEdits(base, record.draft)) return false;
  return record.draft.exercises.every(exercise => exercise.sets.every(set => {
    const before = findSetInSession(base, set.id);
    return before !== null && (sameSetContent(set, before) || (!set.done && !before.done));
  }));
}

/// Shows a newer server copy on this device. Returns null when there is nothing newer, edits are
/// waiting to be sent, or the change is too large to take in quietly.
export async function takeRemoteChanges(accountId: string, remote: Session): Promise<WorkoutRecoveryRecord | null> {
  return writeRecoveryMutation(accountId, async () => {
    const record = await getRecoveryStorage().get(accountId);
    if (!record || record.sessionId !== remote.id || remote.revision <= record.serverSession.revision
      || !canTakeRemote(record, remote)) return null;
    await adoptInto(record, record.serverSession, remote);
    return record;
  });
}

/// Takes in another device's change that arrived inside the answer to this device's own request.
export async function adoptRemoteChanges(accountId: string, base: Session, remote: Session, ownSetId?: string): Promise<WorkoutRecoveryRecord | null> {
  return writeRecoveryMutation(accountId, async () => {
    const record = await getRecoveryStorage().get(accountId);
    if (!record || record.sessionId !== remote.id) return null;
    await adoptInto(record, base, remote, ownSetId);
    return record;
  });
}

async function adoptInto(record: WorkoutRecoveryRecord, base: Session, remote: Session, ownSetId?: string): Promise<void> {
  noteAdoption(base, remote, ownSetId);
  record.draft = mergeRemoteChanges(record.draft, base, remote, ownSetId);
  if (!record.operations.some(operation => operation.type === 'pause' || operation.type === 'resume' || operation.type === 'duration'))
    record.draft = { ...record.draft, startedAt: remote.startedAt, pausedAt: remote.pausedAt, pausedSeconds: remote.pausedSeconds };
  record.serverSession = withCarriedLoadGrids(remote, record.serverSession);
  record.conflict = false;
  if (remote.rest !== undefined && !record.operations.some(operation =>
    operation.type === 'rest' || (operation.type === 'setPatch' && operation.rest))) record.rest = remote.rest;
  record.updatedAt = new Date().toISOString();
  await getRecoveryStorage().put(record);
}

/// Adopts a session the server just returned for a direct change (a swap or a restore). Those run
/// only after this device's queued edits were sent, so the server's copy is the whole workout; the
/// recovery copy takes it too, or a crash before the next edit would reopen the old exercise list.
export async function adoptServerSession(accountId: string, saved: Session): Promise<WorkoutRecoveryRecord | null> {
  return writeRecoveryMutation(accountId, async () => {
    const record = await getRecoveryStorage().get(accountId);
    if (!record || record.sessionId !== saved.id) return null;
    record.serverSession = saved;
    if (record.operations.length === 0) record.draft = saved;
    if (saved.rest !== undefined) record.rest = saved.rest;
    record.updatedAt = new Date().toISOString();
    await getRecoveryStorage().put(record);
    return record;
  });
}
