import type { Exercise, Session, Unit } from '../types';
import { emptyProvenance, type FillProvenance } from './fillProvenance';
import { exerciseLoadGrid, isUntouchedAutoSet, targetReserve, withLiveAdjustment, withOtherRowsAimed, type LoadGrid } from './liveAdjustment';
import { hasStartingTarget } from './setTarget';
import type { SetType } from './setTypes';
import { effortPatch, withSetRemoved, withSetRestored, type RemovedSet } from './workoutDraft';
import { withSetType } from './workoutSetTypes';

/// Runs the same live-adjustment pass as logging a set (without regridding onto a new increment), the
/// same movement's other row included, leaving any value the lifter typed untouched.
export function withExerciseReaimed(
  draft: Session,
  exerciseIndex: number,
  catalog: Exercise[],
  unit: Unit,
  trackRir: boolean,
  provenance?: FillProvenance,
  loadGrid?: LoadGrid
): Session {
  const exercise = draft.exercises[exerciseIndex];
  if (!exercise) return draft;
  const grid = loadGrid ?? exerciseLoadGrid(exercise, catalog, unit);
  const { filled, copied, manual } = provenance ?? emptyProvenance();
  const aimed = withLiveAdjustment(draft, exerciseIndex, null, grid, trackRir, filled, copied, false, manual, false);
  return withOtherRowsAimed(aimed, exerciseIndex, catalog, unit, trackRir, filled, copied, manual);
}

/// Changes a set's type (remembering/restoring AMRAP targets) and re-aims untouched later sets.
export function withSetTypeAndReaim(
  draft: Session,
  exerciseIndex: number,
  setIndex: number,
  type: SetType,
  catalog: Exercise[],
  unit: Unit,
  trackRir: boolean,
  provenance?: FillProvenance,
  loadGrid?: LoadGrid
): Session {
  const oldExercise = draft.exercises[exerciseIndex];
  const oldSet = oldExercise?.sets[setIndex];
  const oldPlan = oldExercise?.prescription[setIndex];
  const untouched = Boolean(
    oldSet && provenance && isUntouchedAutoSet(oldSet, oldPlan, trackRir, provenance.filled, provenance.manual)
  );
  const changed = withSetType(draft, exerciseIndex, setIndex, type, provenance?.amrap);
  if (changed === draft) return draft;
  let prepared = changed;
  if (oldSet && provenance) {
    const nextExercise = changed.exercises[exerciseIndex];
    const nextIndex = nextExercise?.sets.findIndex(set => set.id === oldSet.id) ?? -1;
    const nextSet = nextIndex >= 0 ? nextExercise.sets[nextIndex] : undefined;
    const nextPlan = nextIndex >= 0 ? nextExercise.prescription[nextIndex] : undefined;
    const returnedFromWarmup = oldSet.warmup && nextSet && !nextSet.warmup && !nextPlan?.warmup && !nextSet.done
      && trackRir && !provenance.manual.get(nextSet.id)?.has('rpe') && !provenance.manual.get(nextSet.id)?.has('rir')
      && nextSet.rpe === null && nextSet.rir === null && nextSet.suggestion && hasStartingTarget(nextSet.suggestion, nextPlan);
    if (nextSet && !nextSet.done && !nextSet.warmup && !nextPlan?.warmup && (returnedFromWarmup || (untouched && targetReserve(oldPlan) !== targetReserve(nextPlan)))) {
      const effort = trackRir ? effortPatch(Math.round(targetReserve(nextPlan))) : { rpe: nextSet.rpe, rir: nextSet.rir ?? null };
      const updatedSet = { ...nextSet, rpe: effort.rpe, rir: effort.rir ?? null };
      provenance.filled.set(updatedSet.id, {
        weightKg: updatedSet.weightKg, reps: updatedSet.reps, rpe: updatedSet.rpe, rir: updatedSet.rir ?? null
      });
      prepared = {
        ...changed,
        exercises: changed.exercises.map((exercise, i) => i !== exerciseIndex ? exercise : {
          ...exercise,
          sets: exercise.sets.map((set, si) => si === nextIndex ? updatedSet : set)
        })
      };
    }
  }
  return withExerciseReaimed(prepared, exerciseIndex, catalog, unit, trackRir, provenance, loadGrid);
}

/// Removes a set and re-aims untouched later sets from the remaining logged sets.
export function withSetRemovedAndReaim(
  draft: Session,
  exerciseIndex: number,
  setIndex: number,
  catalog: Exercise[],
  unit: Unit,
  trackRir: boolean,
  provenance?: FillProvenance,
  loadGrid?: LoadGrid
): { next: Session; removed: RemovedSet } | null {
  const removal = withSetRemoved(draft, exerciseIndex, setIndex);
  if (!removal) return null;
  return {
    next: withExerciseReaimed(removal.next, exerciseIndex, catalog, unit, trackRir, provenance, loadGrid),
    removed: removal.removed
  };
}

/// Restores a removed set (respecting logging order) and re-aims untouched later sets.
export function withSetRestoredAndReaim(
  draft: Session,
  removed: RemovedSet,
  catalog: Exercise[],
  unit: Unit,
  trackRir: boolean,
  provenance?: FillProvenance,
  loadGrid?: LoadGrid
): Session | null {
  const restored = withSetRestored(draft, removed);
  if (!restored) return null;
  const exerciseIndex = restored.exercises.findIndex(item => item.id === removed.exerciseId);
  if (exerciseIndex < 0) return restored;
  return withExerciseReaimed(restored, exerciseIndex, catalog, unit, trackRir, provenance, loadGrid);
}
