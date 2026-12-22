import type { ExerciseSetCount } from '../lib/workoutShare';

/// Past this many sets a pip each would be a hairline, so every exercise becomes one bar that fills.
const MAX_PIPS = 30;

/// The whole workout in one line: a pip per working set, grouped by exercise, filled as they are
/// logged. It answers "how far in am I, and how much is left of this exercise" without a number.
export function WorkoutSetPips({ exercises, done, planned }: { exercises: ExerciseSetCount[]; done: number; planned: number }) {
  const counted = exercises.filter(exercise => exercise.total > 0);
  const pips = counted.reduce((total, exercise) => total + exercise.total, 0) <= MAX_PIPS;
  return (
    <div
      className="workout-sets-progress"
      role="progressbar"
      aria-label="Working sets logged"
      aria-valuemin={0}
      aria-valuemax={planned}
      aria-valuenow={Math.min(done, planned)}
      aria-valuetext={`${done} of ${planned} working sets logged`}
    >
      {counted.map(exercise => (
        <span key={exercise.id} className="set-pip-group" style={{ flexGrow: exercise.total }}>
          {pips
            ? Array.from({ length: exercise.total }, (_, index) => <i key={index} className={index < exercise.done ? 'done' : undefined} />)
            : <i><b style={{ transform: `scaleX(${exercise.done / exercise.total})` }} /></i>}
        </span>
      ))}
    </div>
  );
}
