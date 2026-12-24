import type { LoggedSet, SessionExercise, SetPrescription } from '../types';
import { isPercentLoad, isRelativePercentLoad } from './oneRepMax';
import { hasOpenReps } from './setTarget';
import { setKind } from './workoutSetTypes';

const sameLoad = (left: number | null | undefined, right: number | null | undefined) =>
  left != null && right != null && Math.abs(left - right) < 1e-4;

const isOpen = (plan: SetPrescription | undefined) => !plan || plan.repMin == null || plan.repMin <= 0 || hasOpenReps(plan);
const isPercentage = (plan: SetPrescription | undefined) =>
  isPercentLoad(plan?.loadText, plan?.notes) || isRelativePercentLoad(plan?.loadText, plan?.notes);

/// The load an unlogged set for as many reps as possible moves to, or null to leave it alone. It has no
/// rep target to be aimed by, but one the server started at the straight sets' load belongs with them:
/// when today's straight sets were logged or re-aimed at another load, it goes there too. One started at
/// a load of its own keeps it, as does one whose load is no longer the app's (`lastFill` is what the app
/// last wrote there) or whose reps are already entered.
export function openSetLoad(exercise: SessionExercise, sets: LoggedSet[], index: number, lastFill: number | null): number | null {
  const set = sets[index];
  const plan = exercise.prescription[index];
  const start = set.suggestion?.suggestedLoadKg;
  if (set.reps !== null || setKind(set, plan) !== 'straight' || isPercentage(plan)) return null;
  if (!sameLoad(set.weightKg, start) && !sameLoad(set.weightKg, lastFill)) return null;
  for (let before = index - 1; before >= 0; before -= 1) {
    const earlier = exercise.prescription[before];
    if (setKind(sets[before], earlier) !== 'straight' || isOpen(earlier)) continue;
    if (isPercentage(earlier) || !sameLoad(sets[before].suggestion?.suggestedLoadKg, start)) return null;
    const load = sets[before].weightKg;
    return load === null || sameLoad(load, set.weightKg) ? null : load;
  }
  return null;
}
