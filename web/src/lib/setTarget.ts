import type { LoggedSet, SessionExercise, SetPrescription, Unit } from '../types';
import { DEFAULT_EFFORT_TARGET, showReps, showRepEffortTarget, showTarget, targetRirLabel } from './training';
import { isTimedExercise, showTimedTarget } from './setDuration';
import { isPercentLoad } from './oneRepMax';
import { loadEntryFor, loadSign } from './resistanceVariant';
import { showExerciseWeight } from './weightBasis';

/// What one set aims for: its reps and effort, the load beneath it, and why. The load is null when
/// there is none to show; the reason is null when the plan alone sets the target.
export type SetTarget = { reps: string; load: string | null; reason: string | null };

// Mirrors the server's Progression.HasOpenReps: an "AMRAP" or "max reps" set with no count.
const OPEN_REPS = /\b(?:amrap|max(?:imum)?\s+reps?|to\s+failure|failure)\b/i;
export const hasOpenReps = (plan: SetPrescription): boolean =>
  !!plan.repsText?.trim() && OPEN_REPS.test(plan.repsText) && !/\d/.test(plan.repsText);

/// A percentage calculated from recent heavy sets does not need a matching slot in history.
export function hasStartingTarget(suggestion: NonNullable<LoggedSet['suggestion']>, plan?: SetPrescription): boolean {
  return Boolean(suggestion.sourceSessionId || suggestion.sourceDate ||
    (suggestion.suggestedLoadKg !== null && isPercentLoad(plan?.loadText, plan?.notes)));
}

/// The starting progression target stays fixed when other sets are logged. Without a starting
/// suggestion, the row shows the plan's target. Unstated reps stay blank.
export function setTarget(
  set: LoggedSet,
  plan: SetPrescription | undefined,
  exercise: Pick<SessionExercise, 'name' | 'loadModel' | 'trackingMode' | 'weightBasis'>,
  unit: Unit,
  trackRir: boolean
): SetTarget {
  if (!plan) return { reps: '—', load: null, reason: null };
  if (isTimedExercise(exercise)) return { reps: showTimedTarget(plan), load: null, reason: null };
  if (plan.warmup || set.warmup) return { reps: showReps(plan), load: null, reason: null };

  const suggestion = set.suggestion;
  const reason = suggestion?.reason ?? null;
  if (!suggestion || !hasStartingTarget(suggestion, plan)) {
    return { reps: showTarget(plan, trackRir), load: null, reason };
  }

  const open = plan.repMin === null || hasOpenReps(plan);
  const reps = open ? showReps(plan) : String(suggestion.suggestedReps);
  // The default is named so a program that prints no effort still says what the prefilled RIR aims for.
  const effort = trackRir ? targetRirLabel(plan) ?? DEFAULT_EFFORT_TARGET : null;
  const entry = loadEntryFor(exercise);
  const load = suggestion.suggestedLoadKg !== null && entry !== 'bodyweight' && entry !== 'none'
    ? `${loadSign(entry)}${showExerciseWeight(suggestion.suggestedLoadKg, unit, exercise)}`
    : null;
  return { reps: showRepEffortTarget(reps, effort), load, reason };
}
