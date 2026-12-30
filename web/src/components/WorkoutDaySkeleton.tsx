import { DayMusclesSkeleton } from './DayMusclesSkeleton';
import { Skeleton } from './ui/Skeleton';
import './ui/Figure.css';
import './DayExercises.css';
import './ReadOnlyDay.css';
import './SetLines.css';
import './WorkoutDaySkeleton.css';

/// Set lines per exercise: a day is mostly exercises of one to three lines.
const EXERCISE_ROWS = [2, 1, 2];

/// The placeholder for a workout day whose details are still arriving: its size beside the body, the
/// muscles under them and the exercise rows with their set lines, built from the real classes so the
/// sheet keeps its height and the content lands where its outline was. One polite status line names what
/// loads; the shapes are hidden from assistive technology.
export function WorkoutDaySkeleton({ label }: { label: string }) {
  return (
    <div className="workout-day-skeleton" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="day-context" aria-hidden="true"><Skeleton className="workout-day-skeleton-line" style={{ width: '46%' }} /></div>
      <DayMusclesSkeleton lead={<div className="figure-row workout-preview-summary" aria-hidden="true">
        <dl>
          {['84px', '18px', '24px'].map(width => <div key={width}>
            <Skeleton className="workout-day-skeleton-figure" style={{ width }} />
            <Skeleton className="workout-day-skeleton-line workout-day-skeleton-line-short" />
          </div>)}
        </dl>
      </div>} />
      <div className="day-exercises" aria-hidden="true">
        <div className="day-exercises-heading"><h3>Exercises</h3></div>
        <div className="readonly-day-exercises">
          {EXERCISE_ROWS.map((lines, index) => (
            <div key={index} className="readonly-exercise workout-day-skeleton-card">
              <span className="readonly-exercise-figure"><Skeleton className="readonly-exercise-thumb" /></span>
              <div className="readonly-exercise-head">
                <Skeleton className="workout-day-skeleton-name" />
                <Skeleton className="workout-day-skeleton-rest" />
              </div>
              <div className="readonly-exercise-sets">
                {Array.from({ length: lines }, (_, line) => <Skeleton key={line} className="workout-day-skeleton-set" />)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
