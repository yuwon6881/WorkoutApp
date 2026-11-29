import type { DraftExercise, ImportUncertainty } from '../types';

/// An exercise-level flag asks about rest or the set count when its reason names them; any other
/// exercise-level flag (an assistant's either-or, or a link that set words of the written name aside)
/// asks which movement this is.
const ABOUT_REST_OR_SETS = /\b(rest|set count|working sets?|sets? prescription|sets?)\b/i;

export function asksWhichMovement(uncertainty: ImportUncertainty | null | undefined): boolean {
  if (!uncertainty?.flag) return false;
  if (uncertainty.options?.some(option => option.exerciseId)) return true;
  return !ABOUT_REST_OR_SETS.test(uncertainty.reason ?? '');
}

/// A flag the review has answered: it no longer asks, and keeps its reason as provenance.
export const settledUncertainty = (uncertainty: ImportUncertainty): ImportUncertainty =>
  ({ flag: false, reason: uncertainty.reason ?? null });

/// Choosing a different library movement answers a question about which movement the row is, so the
/// flag no longer stays in Uncertain details under the new name. A flag about rest or sets still asks.
export function settleMovementQuestion(exercise: DraftExercise): DraftExercise {
  return exercise.uncertainty && asksWhichMovement(exercise.uncertainty)
    ? { ...exercise, uncertainty: settledUncertainty(exercise.uncertainty) }
    : exercise;
}
