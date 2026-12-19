import type { Bootstrap, ShellBootstrap } from '../types';
import { api } from '../lib/api';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';

export function signInFailed(): boolean {
  return window.location.pathname === '/' && Boolean(new URLSearchParams(window.location.search).get('central_error'));
}

/** The launch summary as app data; the rest of the account loads when a view asks for it. */
export function shellBootstrap(shell: ShellBootstrap): Bootstrap {
  return {
    ...shell, exercises: [], templates: [], programs: [],
    history: { total: 0, page: 0, size: 20, sessions: [] }, resources: {}, historyDeferred: true
  };
}

export function sameRecoveryState(left: WorkoutRecoveryRecord | null, right: WorkoutRecoveryRecord | null): boolean {
  if (left === right) return true;
  return Boolean(left && right
    && left.sessionId === right.sessionId
    && left.updatedAt === right.updatedAt
    && left.conflict === right.conflict
    && left.activeIndex === right.activeIndex
    && (left.activeExerciseUpdatedAt ?? null) === (right.activeExerciseUpdatedAt ?? null)
    && left.operations.length === right.operations.length
    && left.serverSession.revision === right.serverSession.revision);
}

export async function retireCurrentPushDevice(): Promise<void> {
  const [{ deleteWorkoutPushToken, getWorkoutPushDeviceId }, { retireWorkoutPushDevice }] = await Promise.all([
    import('../lib/push/firebaseMessaging'),
    import('../lib/push/cleanup'),
  ]);
  const deviceId = getWorkoutPushDeviceId();
  await retireWorkoutPushDevice(deviceId, deviceId ? () => api.unregisterRestAlertDevice(deviceId) : undefined, deleteWorkoutPushToken);
}
