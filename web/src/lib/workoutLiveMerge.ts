import type { LoggedSet, Session } from '../types';
import type { WorkoutOperation, WorkoutRecoveryRecord } from './workoutRecovery';
import { withCarriedLoadGrids, withUpdatedLoadGrids } from './exerciseLoadGrid';
import { getRecoveryStorage } from './recoveryStorage';
import { canRebaseRestOperation, findSetInSession } from './workoutOperations';
import { sameSetContent, sameWorkoutNonSetEdits } from './workoutRecoveryComparison';
import { newestDraft } from './savingDraft';
import { applyFocusToRecord, settleSentFocusOnRecord } from './workoutFocus';
import { hasPendingRest, writeRecoveryMutation } from './workoutRecoveryLock';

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

/// What an open page shows once the device's copy of the workout changed under it. `shownServer` is
/// the server copy the page was built on.
export function draftWithStoredChanges(current: Session, shownServer: Session, record: WorkoutRecoveryRecord): Session {
  const merged = withAdoptedChanges(current);
  // An edit still being saved is not in the stored copy yet, nor counted among its operations.
  const saving = newestDraft(record.draft) !== record.draft;
  if (saving || record.operations.length > 0) return withUpdatedLoadGrids(merged, record.serverSession);
  if (merged === current) return record.draft;
  // A set or note added here a moment ago is not in the stored copy yet. When the other device left
  // the exercise list alone, that difference is this page's own and must survive the merge.
  return sameWorkoutNonSetEdits(shownServer, record.serverSession) || sameWorkoutNonSetEdits(merged, record.draft)
    ? merged : record.draft;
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
    const remoteHasGrid = after.loadStepKg != null || Boolean(after.availableLoadsKg?.length);
    const localHasGrid = exercise.loadStepKg != null || Boolean(exercise.availableLoadsKg?.length);
    const gridChanged = after.loadStepKg !== before.loadStepKg ||
      JSON.stringify(after.availableLoadsKg ?? null) !== JSON.stringify(before.availableLoadsKg ?? null);
    const grid = remoteHasGrid && (gridChanged || !localHasGrid)
      ? { loadStepKg: after.loadStepKg, availableLoadsKg: after.availableLoadsKg }
      : {};
    // Whether Restore is still offered is the server's to say: a set logged elsewhere can end it.
    return { ...exercise, ...grid, sets, canRestore: after.canRestore, note: exercise.note === before.note ? after.note : exercise.note };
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
  // A rest changed right after logging a set belongs to the rest that set starts, which the server
  // has not seen yet; the one it holds says nothing about it.
  if (operation.type === 'rest' && record.operations.slice(0, record.operations.findIndex(item => item.id === operation.id))
    .some(earlier => earlier.type === 'setPatch' && earlier.rest)) return false;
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

/// True when a full save (an added set, a note, a new set type) and the sets the other device
/// changed fit together: no set was changed on both sides to different values, none the other device
/// changed was removed here, and no logged set ends up behind an open one, which the server refuses.
function saveCombines(ours: Session, base: Session, remote: Session): boolean {
  const compatible = base.exercises.every(exercise => exercise.sets.every(before => {
    const other = findSetInSession(remote, before.id);
    if (sameSetContent(other, before)) return true;
    const mine = findSetInSession(ours, before.id);
    if (!mine || !other) return false;
    return sameSetContent(mine, other) || sameSetContent(mine, before) || (!before.done && !(mine.done && other.done));
  }));
  return compatible && mergeRemoteChanges(ours, base, remote).exercises.every(exercise =>
    exercise.sets.every((set, index) => !set.done || index === 0 || exercise.sets[index - 1].done));
}

const finishing = (record: WorkoutRecoveryRecord): boolean => record.operations.some(operation => operation.type === 'finish');

const loggedSets = (session: Session): LoggedSet[] => session.exercises.flatMap(exercise => exercise.sets).filter(set => set.done);

/// True when every set logged in `from` is logged in `into` with the same values.
export function holdsLoggedSets(into: Session, from: Session): boolean {
  return loggedSets(from).every(set => sameSetContent(findSetInSession(into, set.id), set));
}

/// True when a workout ended on another device already has everything logged here, so nothing is left to send.
export function savedElsewhere(record: WorkoutRecoveryRecord, remote: Session): boolean {
  return !remote.active && record.sessionId === remote.id && record.draft.note === remote.note
    && holdsLoggedSets(remote, record.draft) && record.draft.exercises.every(exercise =>
      !exercise.sets.some(set => set.done) || remote.exercises.some(other => other.id === exercise.id && other.note === exercise.note));
}

/// True when everything waiting here can follow the other device's change without either losing
/// work. The same set logged with different values and a changed exercise list still go to the lifter
/// for review. A workout finished here is saved as it was finished, unless a set logged elsewhere is
/// missing from it.
export function canFollowRemote(record: WorkoutRecoveryRecord, remote: Session): boolean {
  const base = record.serverSession;
  if (!remote.active || !sameWorkoutNonSetEdits(base, remote)) return false;
  const finished = finishing(record);
  if (finished && !holdsLoggedSets(record.draft, remote)) return false;
  return record.operations.every(operation => {
    if (superseded(operation, record, remote)) return true;
    if (finished && (operation.type === 'save' || operation.type === 'setPatch')) return true;
    switch (operation.type) {
      case 'finish': return true;
      case 'save': return saveCombines(operation.draft, base, remote);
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
    const finished = finishing(record);
    record.operations = record.operations.filter(operation => !superseded(operation, record, remote))
      .map(operation => ({
        ...operation,
        revision: null,
        // A full save carries the whole workout, so it has to carry the other device's sets too.
        ...(operation.type === 'save' && !finished ? { draft: mergeRemoteChanges(operation.draft, record.serverSession, remote) } : {})
      }) as WorkoutOperation);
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
    // A logged set being corrected keeps its half-typed values as long as the other device left it alone.
    return before !== null && (sameSetContent(set, before) || (!set.done && !before.done)
      || (set.done && before.done && sameSetContent(before, findSetInSession(remote, set.id))));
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
  const finished = finishing(record);
  noteAdoption(base, remote, ownSetId);
  record.draft = finished ? { ...record.draft, revision: remote.revision } : mergeRemoteChanges(record.draft, base, remote, ownSetId);
  if (!record.operations.some(operation => operation.type === 'pause' || operation.type === 'resume' || operation.type === 'duration'))
    record.draft = { ...record.draft, startedAt: remote.startedAt, pausedAt: remote.pausedAt, pausedSeconds: remote.pausedSeconds };
  record.serverSession = withCarriedLoadGrids(remote, record.serverSession);
  record.conflict = false;
  if (!finished && remote.rest !== undefined && !hasPendingRest(record)) record.rest = remote.rest;
  applyFocusToRecord(record, remote.activeExerciseId, remote.activeExerciseUpdatedAt);
  record.updatedAt = new Date().toISOString();
  await getRecoveryStorage().put(record);
}

/// Adopts a focus-only selection from another device when its server timestamp is newer than this device's.
export async function applyRemoteFocus(
  accountId: string,
  sessionId: string,
  activeExerciseId: string,
  activeExerciseUpdatedAt: string
): Promise<WorkoutRecoveryRecord | null> {
  return writeRecoveryMutation(accountId, async () => {
    const record = await getRecoveryStorage().get(accountId);
    if (!record || record.sessionId !== sessionId) return null;
    if (!applyFocusToRecord(record, activeExerciseId, activeExerciseUpdatedAt)) return null;
    record.serverSession = { ...record.serverSession, activeExerciseId, activeExerciseUpdatedAt };
    record.updatedAt = new Date().toISOString();
    await getRecoveryStorage().put(record);
    return record;
  });
}

/// Records the server's answer to a focus this device sent (`settleSentFocusOnRecord`).
export async function settleSentFocus(
  accountId: string,
  sessionId: string,
  sent: { exerciseId: string; occurredAt: string },
  answer: { activeExerciseId: string | null; activeExerciseUpdatedAt: string | null }
): Promise<WorkoutRecoveryRecord | null> {
  return writeRecoveryMutation(accountId, async () => {
    const record = await getRecoveryStorage().get(accountId);
    if (!record || record.sessionId !== sessionId) return null;
    if (!settleSentFocusOnRecord(record, sent, answer)) return null;
    record.serverSession = {
      ...record.serverSession,
      activeExerciseId: answer.activeExerciseId,
      activeExerciseUpdatedAt: answer.activeExerciseUpdatedAt
    };
    record.updatedAt = new Date().toISOString();
    await getRecoveryStorage().put(record);
    return record;
  });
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
    applyFocusToRecord(record, saved.activeExerciseId, saved.activeExerciseUpdatedAt);
    record.updatedAt = new Date().toISOString();
    await getRecoveryStorage().put(record);
    return record;
  });
}
