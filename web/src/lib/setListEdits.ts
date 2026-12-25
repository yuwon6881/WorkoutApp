import type { Exercise, Session, Unit } from '../types';
import type { FillProvenance } from './fillProvenance';
import { exerciseLoadGrid, withLiveAdjustment, type LoadGrid } from './liveAdjustment';
import type { SetType } from './setTypes';
import { withSetRemoved, withSetRestored, type RemovedSet } from './workoutDraft';
import { withSetType } from './workoutSetTypes';

/// Runs the same live-adjustment pass as logging a set (without regridding onto a new increment),
/// leaving any value the lifter typed untouched.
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
  return withLiveAdjustment(
    draft,
    exerciseIndex,
    null,
    grid,
    trackRir,
    provenance?.filled ?? new Map(),
    provenance?.copied ?? new Map(),
    false,
    provenance?.manual ?? new Map(),
    false
  );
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
  const changed = withSetType(draft, exerciseIndex, setIndex, type, provenance?.amrap);
  if (changed === draft) return draft;
  return withExerciseReaimed(changed, exerciseIndex, catalog, unit, trackRir, provenance, loadGrid);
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
