import type { Preferences, Session } from '../types';
import { ApiError, api } from './api';
import { StartupStorageTimeoutError, waitForStartupStorage } from './startupWait';
import { clearRecovery, refreshRecovery, sameWorkoutEdits, setConflict } from './workoutRecovery';
import type { WorkoutRecoveryRecord } from './workoutRecovery';
import { followRemote, holdsLoggedSets, savedElsewhere, takeRemoteChanges } from './workoutLiveMerge';
import { isNewerFocus } from './workoutFocus';

/// The workout this device holds is not the one open on the server any more: another device finished, discarded
/// or replaced it. Returns null once nothing here is left to keep, or the copy that stays. Only a set logged
/// here that the ended workout lacks is worth asking about; a half-typed number or a rest ends with the workout.
export async function reconcileEndedWorkout(local: WorkoutRecoveryRecord): Promise<WorkoutRecoveryRecord | null> {
  const waiting = local.operations.length > 0 || !sameWorkoutEdits(local.draft, local.serverSession);
  if (!waiting) return letGo(local);
  let remote: Session | null = null;
  try {
    remote = await api.getWorkout(local.sessionId);
  } catch (failure) {
    // How it ended is not known yet. The copy stays as it is until a later read or its own save finds out.
    if (!(failure instanceof ApiError && failure.status === 404)) return local;
  }
  // Open after all, so the launch answer was older than the workout.
  if (remote?.active) return local;
  const finishing = local.operations.some(operation => operation.type === 'finish');
  const kept = remote ? savedElsewhere(local, remote) : !finishing && holdsLoggedSets(local.serverSession, local.draft);
  if (kept) return letGo(local);
  // A discarded workout is gone from the server: the copy is marked over, so nothing here can open it again.
  const ended = remote ?? { ...local.serverSession, active: false };
  return await waitForStartupStorage(setConflict(local.accountId, true, ended)) ?? local;
}

async function letGo(local: WorkoutRecoveryRecord): Promise<null> {
  try { await waitForStartupStorage(clearRecovery(local.accountId, local.sessionId)); }
  catch (failure) { if (failure instanceof StartupStorageTimeoutError) throw failure; }
  return null;
}

/// The app reopened on the workout this device already holds: decide whether its copy, the
/// server's, or a review of both is what the lifter sees.
export async function reconcileReopenedWorkout(
  local: WorkoutRecoveryRecord,
  server: Session,
  account: { id: string; displayName: string },
  preferences: Preferences
): Promise<WorkoutRecoveryRecord> {
  // Asked before edits this device has sent since, so the answer is older than what it already holds.
  // Taken as news, it would read as another device's change and stop a waiting finish for good.
  if (server.revision < local.serverSession.revision) return local;
  // A finish held for review goes out by itself once nothing logged elsewhere is missing from it.
  if (local.conflict && local.operations.some(operation => operation.type === 'finish'))
    return await followRemote(account.id, local, server) ?? await setConflict(account.id, true, server) ?? local;
  const hasPending = local.operations.length > 0;
  const operationWasSent = local.operations[0]?.revision !== null && local.operations[0] !== undefined;
  if (hasPending && !operationWasSent && local.serverSession.revision !== server.revision && !sameWorkoutEdits(local.serverSession, server)) {
    // Different sets logged on two devices belong together; only a real clash needs a review.
    return await followRemote(account.id, local, server) ?? await setConflict(account.id, true, server) ?? local;
  }
  if (!hasPending && !sameWorkoutEdits(local.draft, server) && local.serverSession.revision !== server.revision) {
    if (!sameWorkoutEdits(local.draft, local.serverSession)) return await takeRemoteChanges(account.id, server) ?? await setConflict(account.id, true, server) ?? local;
    return await refreshRecovery(account.id, account.displayName, server, preferences) ?? local;
  }
  if (sameWorkoutEdits(local.draft, server)) {
    // The whole workout is compared, not only its revision: the active gym's loads come with every read
    // and change without moving it.
    const sameMeta = !local.conflict
      && local.displayName === account.displayName
      && local.preferences.unit === preferences.unit
      && local.preferences.theme === preferences.theme
      && local.preferences.restSeconds === preferences.restSeconds
      && local.preferences.restAlerts === preferences.restAlerts
      && local.preferences.trackRir === preferences.trackRir
      && !isNewerFocus(server.activeExerciseUpdatedAt, local.activeExerciseUpdatedAt)
      && JSON.stringify(local.rest ?? null) === JSON.stringify(server.rest ?? null)
      && JSON.stringify(local.serverSession) === JSON.stringify(server);
    if (sameMeta) return local;
    return await refreshRecovery(account.id, account.displayName, server, preferences) ?? local;
  }
  if (!operationWasSent && sameWorkoutEdits(local.serverSession, server)) {
    // A draft that differs from the server with nothing queued can never be sent; it is a copy an
    // earlier reopen left behind, so the server's copy replaces it.
    if (!hasPending && !local.conflict) return await refreshRecovery(account.id, account.displayName, server, preferences) ?? local;
    return await setConflict(account.id, false, server) ?? local;
  }
  return local;
}
