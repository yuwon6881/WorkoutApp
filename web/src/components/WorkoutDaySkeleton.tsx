import { Skeleton } from './ui/Skeleton';
import './ui/Figure.css';
import './ProgramMusclePreview.css';
import './DayExercises.css';
import './ReadOnlyDay.css';
import './WorkoutDaySkeleton.css';

const MUSCLE_TILES = 6;
/// Set lines per exercise: a day is mostly exercises of one to three lines.
const EXERCISE_ROWS = [2, 1, 2];

/// The placeholder for a workout day whose details are still arriving: the "Muscles worked" tiles
/// and the exercise rows with their set lines, built from the real classes so the sheet keeps its
/// height and the content lands where its outline was. One polite status line names what loads;
/// the shapes are hidden from assistive technology.
export function WorkoutDaySkeleton({ label, summary = false }: {
  label: string;
  /** The start preview leads with its time, exercise and set figures; reserve that row too. */
  summary?: boolean;
}) {
  return (
    <div className="workout-day-skeleton" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      {summary && <div className="figure-row workout-preview-summary" aria-hidden="true">
        <dl>
          {['62%', '34%', '42%'].map(width => <div key={width}>
            <Skeleton className="workout-day-skeleton-line workout-day-skeleton-line-short" />
            <Skeleton className="workout-day-skeleton-figure" style={{ width }} />
          </div>)}
        </dl>
      </div>}
      <div className="draft-day-muscles" aria-hidden="true">
        <div className="program-muscle-preview">
          <div className="program-muscle-header">
            <h3 className="program-muscle-heading">Muscles worked</h3>
          </div>
          <div className="program-muscle-grid">
            {Array.from({ length: MUSCLE_TILES }, (_, index) => (
              <div key={index} className="program-muscle-item">
                <div className="program-muscle-tile workout-day-skeleton-tile">
                  <Skeleton className="program-muscle-figure" />
                  <span className="workout-day-skeleton-copy">
                    <Skeleton className="workout-day-skeleton-line" />
                    <Skeleton className="workout-day-skeleton-line workout-day-skeleton-line-short" />
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="day-exercises" aria-hidden="true">
        <div className="day-exercises-heading"><h3>Exercises</h3></div>
        <div className="readonly-day-exercises">
          {EXERCISE_ROWS.map((lines, index) => (
            <div key={index} className="readonly-exercise workout-day-skeleton-card">
              <Skeleton className="readonly-exercise-thumb" />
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
