import { useId, type ReactNode } from 'react';
import { showSetCount } from '../lib/training';
import './DayExercises.css';

/// The exercises of a day under a heading of their own, ruled off from the muscles above them. Every
/// view of a day uses it: the plan as printed, the program editor and the workout editor. Beside the
/// heading stands the day's working sets or, once a muscle is chosen, how many exercises train it,
/// since the ones that do are often further down than the sheet shows.
export function DayExercises({ exercises, selectedMuscle = null, dimmed, showTotal = true, children }: {
  exercises: readonly { sets: readonly { warmup: boolean }[] }[];
  selectedMuscle?: string | null;
  /** The exercises that do not train the chosen muscle. */
  dimmed?: ReadonlySet<string> | null;
  /** Off where the sheet already states its set total. */
  showTotal?: boolean;
  children: ReactNode;
}) {
  const headingId = useId();
  const training = exercises.length - (dimmed?.size ?? 0);
  const workingSets = exercises.reduce((total, exercise) => total + exercise.sets.filter(set => !set.warmup).length, 0);
  const total = showTotal && workingSets > 0 ? showSetCount(workingSets) : '';
  return (
    <section className="day-exercises" aria-labelledby={headingId}>
      <div className="day-exercises-heading">
        <h3 id={headingId}>Exercises</h3>
        <span className="day-exercises-note" role="status">
          {selectedMuscle && dimmed
            ? `${training} of ${exercises.length} ${training === 1 ? 'trains' : 'train'} ${selectedMuscle}`
            : total}
        </span>
      </div>
      {children}
    </section>
  );
}
