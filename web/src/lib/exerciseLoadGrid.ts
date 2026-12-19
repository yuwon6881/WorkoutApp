import type { Exercise, Session, SessionExercise, Unit } from '../types';
import { defaultLoadStepKg } from './training';
import type { LoadGrid } from './liveAdjustmentAim';

/** The one load grid every logger control uses: steppers, live re-aiming, warm-ups and snapping.
 * The server resolves the active gym's grid onto each exercise of the open workout and refreshes it
 * on every read, and a grid saved mid-workout is written onto the draft, so an offline-recovered
 * workout with no catalog still steps against the gym's weights. The catalog and the unit default
 * are the fallbacks for a workout read before the server carried a grid. */
export function exerciseLoadGrid(exercise: SessionExercise, catalog: Exercise[], unit: Unit): LoadGrid {
  if (exercise.loadStepKg != null || exercise.availableLoadsKg?.length)
    return { stepKg: exercise.loadStepKg ?? defaultLoadStepKg(unit), availableLoadsKg: exercise.availableLoadsKg?.length ? exercise.availableLoadsKg : null };
  const library = catalog.find(item => item.id === exercise.exerciseId);
  return { stepKg: library?.loadStepKg ?? defaultLoadStepKg(unit), availableLoadsKg: library?.availableLoadsKg ?? null };
}

/** Settings saved during the workout apply to every row of that exercise in the draft. */
export function withLoadGrid(draft: Session, exerciseId: string, grid: LoadGrid): Session {
  if (!draft.exercises.some(exercise => exercise.exerciseId === exerciseId)) return draft;
  return {
    ...draft,
    exercises: draft.exercises.map(exercise => exercise.exerciseId === exerciseId
      ? { ...exercise, loadStepKg: grid.stepKg, availableLoadsKg: grid.availableLoadsKg } : exercise)
  };
}

/** Adopts server-authoritative load grids onto a draft without touching sets or creating a copy when unchanged. */
export function withUpdatedLoadGrids(draft: Session, server: Session): Session {
  let changed = false;
  const exercises = draft.exercises.map(exercise => {
    const remote = server.exercises.find(item => item.id === exercise.id);
    if (!remote || !hasGrid(remote)) return exercise;
    const sameStep = exercise.loadStepKg === remote.loadStepKg;
    const sameLoads = (exercise.availableLoadsKg?.length ?? 0) === (remote.availableLoadsKg?.length ?? 0)
      && (exercise.availableLoadsKg ?? []).every((value, index) => value === remote.availableLoadsKg?.[index]);
    if (sameStep && sameLoads) return exercise;
    changed = true;
    return { ...exercise, loadStepKg: remote.loadStepKg, availableLoadsKg: remote.availableLoadsKg };
  });
  return changed ? { ...draft, exercises } : draft;
}

const hasGrid = (exercise: SessionExercise) => exercise.loadStepKg != null || Boolean(exercise.availableLoadsKg?.length);

/** A set patch answers without load grids (it is the logger's hot path), so a saved copy taken from
 * one keeps the grid this device already had for each exercise. */
export function withCarriedLoadGrids(saved: Session, previous: Session | null | undefined): Session {
  if (!previous || saved.exercises.every(hasGrid)) return saved;
  const known = new Map(previous.exercises.filter(hasGrid).map(exercise => [exercise.id, exercise]));
  if (!known.size) return saved;
  return {
    ...saved,
    exercises: saved.exercises.map(exercise => {
      const before = hasGrid(exercise) ? null : known.get(exercise.id);
      return before ? { ...exercise, loadStepKg: before.loadStepKg, availableLoadsKg: before.availableLoadsKg } : exercise;
    })
  };
}
