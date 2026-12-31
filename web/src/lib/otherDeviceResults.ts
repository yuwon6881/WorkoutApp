import type { Exercise, Session, SessionExercise, Unit } from '../types';
import { withEmptyLoadsFilled, withLoadsFromOtherRows } from './emptyLoadFill';
import { exerciseLoadGrid } from './exerciseLoadGrid';
import type { FillProvenance } from './fillProvenance';
import { withLiveAdjustment } from './liveAdjustment';
import { isSameMovement, kindsWithoutOwnStart } from './otherRows';
import { isUnplannedWorkout } from './workoutDraft';

/// The logged sets a row's later sets are aimed from: its own and, for a row with nothing of its own to
/// go by at this gym, those of the same movement's other rows.
function resultsOf(exercises: readonly SessionExercise[], index: number): string {
  const exercise = exercises[index];
  const others = kindsWithoutOwnStart(exercise).size === 0 ? []
    : exercises.filter((row, rowIndex) => rowIndex !== index && isSameMovement(row, exercise)).map(loggedIn).filter(Boolean);
  return [loggedIn(exercise), ...others].join(others.length ? '||' : '');
}

function loggedIn(exercise: SessionExercise): string {
  return exercise.sets.filter(set => set.done && !set.warmup)
    .map(set => [set.id, set.weightKg, set.reps, set.rpe, set.rir ?? null].join(':')).join('|');
}

/// A draft written on this page is already aimed from the sets logged in it.
export function noteAimedResults(log: FillProvenance, draft: Session): void {
  draft.exercises.forEach((exercise, index) => log.results.set(exercise.id, resultsOf(draft.exercises, index)));
}

/**
 * The draft with the untouched sets after one logged, corrected or undone on another device aimed from it,
 * as they would be had it been logged here. The watch sends only the set it logged, and reads its own later
 * sets the same way (`LiveAim.kt`), so without this the page would go on showing the values from before.
 *
 * Like the watch's, this is a reading of the workout and never an edit of its own: a value sent for a set nobody
 * has logged counts as chosen on the other device, which would then stop aiming that set for itself.
 */
export function withOtherResultsAimed(draft: Session, log: FillProvenance, catalog: Exercise[], unit: Unit, trackRir: boolean): Session {
  if (!draft.active || isUnplannedWorkout(draft)) return draft;
  return draft.exercises.reduce((current, exercise, index) => {
    if (resultsOf(draft.exercises, index) === (log.results.get(exercise.id) ?? '')) return current;
    const aimed = withLiveAdjustment(current, index, null, exerciseLoadGrid(exercise, catalog, unit), trackRir,
      log.filled, log.copied, false, log.manual, false);
    const lastLogged = exercise.sets.reduce((last, set, position) => set.done && !set.warmup ? position : last, -1);
    return withLoadsFromOtherRows(lastLogged < 0 ? aimed : withEmptyLoadsFilled(aimed, index, lastLogged, log.copied, log.manual),
      index, log.copied, log.manual);
  }, draft);
}
