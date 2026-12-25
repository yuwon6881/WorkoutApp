import type { Preferences, Session } from '../types';
import { refreshRecovery, sameWorkoutEdits, setConflict } from './workoutRecovery';
import type { WorkoutRecoveryRecord } from './workoutRecovery';
import { followRemote, takeRemoteChanges } from './workoutLiveMerge';
import { isNewerFocus } from './workoutFocus';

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
