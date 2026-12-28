import { ApiError, api } from './api';
import {
  acknowledgeOperation, acknowledgePreparedStart, bindOperation, clearRecovery, collapseRejectedSetPatch, getRecovery, sameWorkoutEdits,
  setConflict, withRecoveryLock
} from './workoutRecovery';
import { canRebaseSetPatch, canRebaseRestOperation, findSetInSession } from './workoutRecoveryComparison';
import { foldBacklog, foldStoredBacklog } from './workoutBacklog';
import { adoptRemoteChanges, followRemote, savedElsewhere } from './workoutLiveMerge';
import { validateSessionDraft } from './validation';
import type { WorkoutRecoveryRecord } from './workoutRecovery';
import type { Session } from '../types';

export type RecoveryDrainHandlers = {
  onSaved: (session: Session, recovery: WorkoutRecoveryRecord | null) => void;
  onFinished: (session: Session) => void | Promise<void>;
  onConflict: (recovery: WorkoutRecoveryRecord, remote: Session) => void;
  onFinishReview?: (session: Session, recovery: WorkoutRecoveryRecord | null) => void;
  /// Another device changed the workout and the queued edits were moved onto its copy.
  onFollowed?: (session: Session, recovery: WorkoutRecoveryRecord) => void;
};

/// Two devices logging at once settle in one or two passes; more than this is a loop.
const MAX_FOLLOWS = 5;

/// Last-resort path for an online workout when local IndexedDB is unavailable. These requests
/// remain idempotent within the open page, but cannot recover after the page itself is lost.
export function applyOnlineTiming(
  sessionId: string, kind: 'pause' | 'resume', revision: number, mutationId: string, occurredAt: string
): Promise<Session> {
  const input = { revision, mutationId, occurredAt };
  return kind === 'pause' ? api.pauseWorkout(sessionId, input) : api.resumeWorkout(sessionId, input);
}

export function applyOnlineDuration(
  sessionId: string, durationSeconds: number, revision: number, mutationId: string, occurredAt: string
): Promise<Session> {
  return api.adjustWorkoutDuration(sessionId, { revision, mutationId, durationSeconds, occurredAt });
}

export async function finishOnlineWithoutRecovery(
  draft: Session, revision: number, saveMutationId: string, finishMutationId: string, finishedAt: string,
  planUpdate?: import('./finishPlanContract').FinishPlanUpdateInput
): Promise<Session> {
  const saved = await api.saveWorkout(draft.id, sessionPayload(draft, revision, saveMutationId));
  try {
    return await api.finishWorkout(draft.id, {
      revision: saved.revision, mutationId: finishMutationId, finishedAt, ...(planUpdate ? { planUpdate } : {})
    });
  } catch (failure) {
    if (planUpdate && failure instanceof ApiError && failure.conflict) {
      const remote = await api.getWorkout(draft.id).catch(() => null);
      if (remote?.active && remote.revision === saved.revision) throw new FinishPlanReviewError(remote);
    }
    throw failure;
  }
}

export class FinishPlanReviewError extends ApiError {
  constructor(public readonly session: Session) {
    super('The program changed. Review its changes again, or save just this workout.', 409);
  }
}

export async function drainWorkoutOutbox(
  accountId: string,
  sessionId: string,
  getServerSession: () => Session,
  handlers: RecoveryDrainHandlers
): Promise<void> {
  await withRecoveryLock(accountId, sessionId, async () => {
    let follows = 0;
    /// Another device ended this workout with everything logged here in it, so there is nothing left to send.
    const settled = async (recovery: WorkoutRecoveryRecord, remote: Session) => {
      if (!savedElsewhere(recovery, remote)) return false;
      await clearRecovery(accountId, remote.id);
      await handlers.onFinished(remote);
      return true;
    };
    while (true) {
      let recovery = await getRecovery(accountId);
      if (!recovery || recovery.sessionId !== sessionId) return;
      if (recovery.conflict) throw new ApiError('This workout changed on another device. Review both versions before saving.', 409);
      if (recovery.pendingStart) {
        const saved = await api.startPreparedWorkout(sessionId, recovery.serverSession.startedAt, recovery.unansweredStart);
        const next = await acknowledgePreparedStart(accountId, saved);
        handlers.onSaved(saved, next);
        continue;
      }
      if (recovery.operations.length === 0) return;
      if (foldBacklog(recovery.operations, recovery.serverSession))
        recovery = await foldStoredBacklog(accountId, sessionId) ?? recovery;
      let operation = recovery.operations[0];
      // The stored copy can be ahead of the caller's when another device's change was just taken in.
      const heldServer = getServerSession();
      const currentServer = recovery.serverSession.revision > heldServer.revision ? recovery.serverSession : heldServer;

      if (operation.revision === null) {
        let rebasable = false;
        if (sameWorkoutEdits(currentServer, recovery.serverSession)) {
          rebasable = true;
        } else if (operation.type === 'setPatch') {
          rebasable = canRebaseSetPatch(currentServer, recovery.serverSession, operation.setId);
        } else if (operation.type === 'rest') {
          rebasable = canRebaseRestOperation(currentServer, recovery.serverSession, operation.rest);
        }

        if (!rebasable) {
          if (await settled(recovery, currentServer)) return;
          const followed = follows++ < MAX_FOLLOWS ? await followRemote(accountId, recovery, currentServer) : null;
          if (followed) {
            handlers.onFollowed?.(currentServer, followed);
            continue;
          }
          recovery = await setConflict(accountId, true, currentServer) ?? recovery;
          handlers.onConflict(recovery, currentServer);
          throw new ApiError('This workout changed on another device. Your local changes are safe; review both versions.', 409);
        }
        if (currentServer.revision !== recovery.serverSession.revision)
          recovery = await setConflict(accountId, false, currentServer) ?? recovery;
        recovery = await bindOperation(
          accountId,
          operation.id,
          currentServer.revision,
          operation.type === 'rest' ? (currentServer.rest?.generation ?? null) : undefined
        );
        operation = recovery.operations[0];
      }

      let saved: Session;
      try {
        switch (operation.type) {
          case 'save':
            saved = await api.saveWorkout(sessionId, sessionPayload(operation.draft, operation.revision!, operation.id));
            break;
          case 'setPatch':
            saved = await api.patchWorkoutSet(sessionId, operation.setId, {
              ...operation.patch,
              ...(operation.rest ? { rest: operation.rest } : {}),
              revision: operation.revision!,
              mutationId: operation.id
            });
            break;
          case 'rest':
            // Freeze expectedGeneration at bind time so a lost-response retry matches the server's
            // idempotency receipt even if currentServer already reflects the committed generation.
            saved = await api.mutateWorkoutRest(sessionId, {
              ...operation.rest,
              expectedGeneration: operation.expectedGeneration !== undefined
                ? operation.expectedGeneration
                : (currentServer.rest?.generation ?? null),
              revision: operation.revision!,
              mutationId: operation.id
            });
            break;
          case 'pause':
            saved = await api.pauseWorkout(sessionId, { revision: operation.revision!, mutationId: operation.id, occurredAt: operation.occurredAt });
            break;
          case 'resume':
            saved = await api.resumeWorkout(sessionId, { revision: operation.revision!, mutationId: operation.id, occurredAt: operation.occurredAt });
            break;
          case 'duration':
            saved = await api.adjustWorkoutDuration(sessionId, { revision: operation.revision!, mutationId: operation.id, durationSeconds: operation.durationSeconds, occurredAt: operation.occurredAt });
            break;
          case 'finish':
            saved = await api.finishWorkout(sessionId, {
              revision: operation.revision!, mutationId: operation.id,
              finishedAt: operation.finishedAt,
              ...(operation.planUpdate ? { planUpdate: operation.planUpdate } : {})
            });
            break;
        }
      } catch (failure) {
        if (failure instanceof ApiError && failure.conflict) {
          const remote = await api.getWorkout(sessionId).catch(() => null);
          if (remote) {
            if (await settled(recovery, remote)) return;
            // An unchanged active workout proves this program update never committed.
            // Release only the finish intent so current day revisions can be reviewed again.
            if (operation.type === 'finish' && operation.planUpdate && remote.active &&
                remote.revision === operation.revision && sameWorkoutEdits(remote, recovery.serverSession)) {
              const next = await acknowledgeOperation(accountId, operation.id, remote);
              handlers.onFinishReview?.(remote, next);
              return;
            }
            // A newer revision means another device got there first, not that the edits clash.
            const followed = remote.revision !== operation.revision && follows++ < MAX_FOLLOWS
              ? await followRemote(accountId, recovery, remote) : null;
            if (followed) {
              handlers.onFollowed?.(remote, followed);
              continue;
            }
            recovery = await setConflict(accountId, true, remote) ?? recovery;
            handlers.onConflict(recovery, remote);
          }
        }
        if (operation.type === 'setPatch' && failure instanceof ApiError && failure.status === 400 &&
            !validateSessionDraft(recovery.draft)) {
          const repaired = await collapseRejectedSetPatch(accountId, sessionId, operation.id);
          if (repaired) {
            recovery = repaired;
            continue;
          }
        }
        throw failure;
      }

      const expectedRevision = operation.revision! + 1;
      if (operation.type !== 'finish' && saved.revision > expectedRevision &&
        !sameWorkoutEdits(saved, operation.type === 'save' ? operation.draft : currentServer)) {
        let applied = false;
        if (operation.type === 'setPatch') {
          const appliedSet = findSetInSession(saved, operation.setId);
          if (appliedSet) {
            applied = (operation.patch.weightKg === undefined || appliedSet.weightKg === operation.patch.weightKg) &&
              (operation.patch.reps === undefined || appliedSet.reps === operation.patch.reps) &&
              (operation.patch.durationSeconds === undefined || (appliedSet.durationSeconds ?? null) === operation.patch.durationSeconds) &&
              (operation.patch.done === undefined || appliedSet.done === operation.patch.done);
          }
        } else if (operation.type === 'rest') {
          applied = true;
        }
        if (!applied) {
          recovery = await setConflict(accountId, true, saved) ?? recovery;
          handlers.onConflict(recovery, saved);
          throw new ApiError('Another device changed this workout while it was syncing. Your local changes are safe for review.', 409);
        }
      }

      recovery = await acknowledgeOperation(accountId, operation.id, saved) ?? recovery;
      // The answer can also carry what another device changed meanwhile, such as a set the watch
      // logged while this rest change was on its way. A rest change that altered nothing leaves the
      // revision alone, so there the workout itself says whether anything else moved.
      const movedElsewhere = saved.revision > expectedRevision ||
        (operation.type === 'rest' && !sameWorkoutEdits(saved, currentServer));
      if ((operation.type === 'rest' || operation.type === 'setPatch') && movedElsewhere)
        recovery = await adoptRemoteChanges(accountId, currentServer, saved,
          operation.type === 'setPatch' ? operation.setId : undefined) ?? recovery;
      if (operation.type === 'finish') {
        await clearRecovery(accountId, saved.id);
        await handlers.onFinished(saved);
        return;
      }
      handlers.onSaved(saved, recovery);
      if (recovery.operations.length === 0) return;
    }
  });
}

export function sessionPayload(session: Session, revision: number, idempotencyId: string) {
  return {
    note: session.note,
    revision,
    idempotencyId,
    exercises: session.exercises.map(exercise => ({
      id: exercise.id,
      exerciseId: exercise.exerciseId,
      nameSnapshot: exercise.name,
      note: exercise.note,
      prescription: exercise.prescription,
      sequenceGroup: exercise.sequenceGroup,
      substitutions: exercise.substitutions,
      loadModel: exercise.loadModel,
      sourceTemplateExerciseId: exercise.sourceTemplateExerciseId,
      sourceSlotKey: exercise.sourceSlotKey,
      sourcePhaseId: exercise.sourcePhaseId,
      sourcePage: exercise.sourcePage,
      // Omitting it would erase the exercise's rest timer on the server with every full save.
      restSeconds: exercise.restSeconds ?? null,
      sets: exercise.sets.map(set => ({
        id: set.id,
        weightKg: set.weightKg,
        reps: set.reps,
        durationSeconds: set.durationSeconds ?? null,
        rpe: set.rpe,
        rir: set.rir ?? null,
        done: set.done,
        warmup: set.warmup,
        resistanceMode: set.resistanceMode
      }))
    }))
  };
}
