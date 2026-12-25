import type { Session } from '../types';
import { loadIsHelp } from './resistanceVariant';

export type FinishOptions = {
  /** Finish is durable on this device while server sync completes in the background. */
  optimistic?: boolean;
  /** The server confirmed a finish sent while its workout was closed. */
  background?: boolean;
};

/// Builds the immediate finished-workout view from the locally durable draft so the completion
/// modal opens without waiting on network round-trips. Volume matches WorkoutAccounting.Volume.
export function buildOptimisticFinishedSession(draft: Session, finishedAt: string): Session {
  let completedSets = 0;
  let warmupSets = 0;
  let externalVolume = 0;
  let hasExternalVolume = false;
  let systemVolume = 0;
  let hasSystemVolume = false;

  for (const exercise of draft.exercises) {
    const model = exercise.loadModel ?? 'external';
    for (const set of exercise.sets) {
      if (!set.done) continue;
      if (set.warmup) {
        warmupSets += 1;
        continue;
      }
      completedSets += 1;
      if (set.durationSeconds != null || set.reps == null) continue;
      if (model === 'external' && set.weightKg != null && set.systemLoadKg == null && !loadIsHelp(model, set.resistanceMode, exercise.name)) {
        externalVolume += set.weightKg * set.reps;
        hasExternalVolume = true;
      } else if (model === 'full_bodyweight' && set.systemLoadKg != null) {
        systemVolume += set.systemLoadKg * set.reps;
        hasSystemVolume = true;
      }
    }
  }

  return {
    ...draft,
    active: false,
    finishedAt,
    completedSets,
    warmupSets,
    volumeKg: hasExternalVolume ? externalVolume : null,
    systemVolumeKg: hasSystemVolume ? systemVolume : null
  };
}

/// Reconciles the currently displayed detail modal when the server acknowledges a finished workout.
/// An optimistic completion modal upgrades in place with authoritative PRs and program updates; if
/// the user already dismissed it (or opened another workout), background sync must not reopen it.
export function reconcileCompletedDetail(
  current: Session | null,
  saved: Session,
  wasOptimistic: boolean
): Session | null {
  if (!wasOptimistic) return saved;
  return current?.id === saved.id ? saved : current;
}
