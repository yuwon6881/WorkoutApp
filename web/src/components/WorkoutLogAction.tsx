import { useRef } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import type { NextUp } from '../lib/workoutLogging';
import { Button } from './ui/Button';

/// A second tap this soon is the same tap: without it a double tap would log the next set too.
const REPEAT_MS = 700;

/// The one thing to do next, under the thumb on a phone: log the set the lifter is on, or move to
/// the exercise that still has sets. It presses the set's own tick, so logging has a single path
/// with the same checks, nudge and rest; a set still missing its reps opens the reps keypad first.
export function WorkoutLogAction({ next, onOpenExercise }: {
  next: NextUp;
  onOpenExercise: (exerciseId: string) => void;
}) {
  const pressedAt = useRef(-REPEAT_MS);
  const log = () => {
    const now = performance.now();
    if (now - pressedAt.current < REPEAT_MS) return;
    pressedAt.current = now;
    const current = document.querySelector<HTMLElement>(`[data-set-id="${CSS.escape(next.setId)}"]`);
    if (!current) { onOpenExercise(next.exerciseId); return; }
    const reps = current.querySelector<HTMLInputElement>('.reps-cell input');
    if (reps && reps.value === '') { reps.click(); return; }
    current.querySelector<HTMLButtonElement>('.set-log-checkbox')?.click();
  };
  return (
    <Button variant="primary" className="workout-log-btn" onClick={log}>
      <Check size={20} strokeWidth={2.6} aria-hidden="true" />
      <span>Log {next.detail}</span>
    </Button>
  );
}

export function WorkoutNextExercise({ next, onOpenExercise }: {
  next: NextUp;
  onOpenExercise: (exerciseId: string) => void;
}) {
  return (
    <Button variant="secondary" className="workout-log-btn" onClick={() => onOpenExercise(next.exerciseId)}>
      <span>Go to {next.name}</span>
      <ArrowRight size={20} aria-hidden="true" />
    </Button>
  );
}
