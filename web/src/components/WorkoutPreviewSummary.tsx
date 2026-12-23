import type { ReactNode } from 'react';
import type { DraftExercise } from '../types';
import { FigureRow } from './ui/Figure';

/// The day at a glance before Start: approximate length, exercises and working sets, as figures
/// rather than a sentence. When the plan prints rest ranges the estimate uses their average, which
/// the workout menu can change; that stays in the figure's title and accessible text, not on screen.
export function WorkoutPreviewSummary({ exercises, minutes, restRange, footer }: {
  exercises: DraftExercise[];
  minutes: number | null;
  restRange: boolean;
  /** An optional full-width row (such as the gym selector) under the figures. */
  footer?: ReactNode;
}) {
  const workingSets = exercises.reduce((total, exercise) => total + exercise.sets.filter(set => !set.warmup).length, 0);
  const restNote = restRange
    ? 'At the average of the printed rests; choose Minimal or Maximal in the workout menu'
    : 'At the planned rests';
  return <FigureRow className="workout-preview-summary" label="Workout summary" items={[
    { label: 'Est. time', value: minutes === null ? '—' : `${minutes} min`, title: minutes === null ? undefined : restNote },
    { label: exercises.length === 1 ? 'Exercise' : 'Exercises', value: String(exercises.length) },
    { label: workingSets === 1 ? 'Working set' : 'Working sets', value: String(workingSets) }
  ]}>
    {footer}
    {minutes !== null && <span className="sr-only">{`About ${minutes} minutes. ${restNote}.`}</span>}
  </FigureRow>;
}
