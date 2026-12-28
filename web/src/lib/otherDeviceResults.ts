import type { Exercise, Session, SessionExercise, Unit } from '../types';
import { withEmptyLoadsFilled } from './emptyLoadFill';
import { exerciseLoadGrid } from './exerciseLoadGrid';
import type { FillProvenance } from './fillProvenance';
import { withLiveAdjustment } from './liveAdjustment';
import { isUnplannedWorkout } from './workoutDraft';

/// The logged working sets of an exercise, which are all its later sets are aimed from.
function resultsOf(exercise: SessionExercise): string {
  return exercise.sets.filter(set => set.done && !set.warmup)
    .map(set => [set.id, set.weightKg, set.reps, set.rpe, set.rir ?? null].join(':')).join('|');
}

/// A draft written on this page is already aimed from the sets logged in it.
export function noteAimedResults(log: FillProvenance, draft: Session): void {
  for (const exercise of draft.exercises) log.results.set(exercise.id, resultsOf(exercise));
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
    if (resultsOf(exercise) === (log.results.get(exercise.id) ?? '')) return current;
    const aimed = withLiveAdjustment(current, index, null, exerciseLoadGrid(exercise, catalog, unit), trackRir,
      log.filled, log.copied, false, log.manual, false);
    const lastLogged = exercise.sets.reduce((last, set, position) => set.done && !set.warmup ? position : last, -1);
    return lastLogged < 0 ? aimed : withEmptyLoadsFilled(aimed, index, lastLogged, log.copied, log.manual);
  }, draft);
}
