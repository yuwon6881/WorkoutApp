import type { Exercise, TemplateExercise } from '../types';
import { showTimedTarget } from './setDuration';
import { showReps } from './training';

/// What a saved workout asks of one exercise, in the few words a card has room for: "3 × 8–12".
export function plannedSetsLabel(exercise: TemplateExercise, library: Exercise | undefined): string {
  const working = exercise.sets.filter(set => !set.warmup);
  const target = !working[0] ? '—' : library?.trackingMode === 'duration' ? showTimedTarget(working[0]) : showReps(working[0]);
  return `${working.length} × ${target}`;
}
