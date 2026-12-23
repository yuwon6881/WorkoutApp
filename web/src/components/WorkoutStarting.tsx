import { LiftLoader } from './ui/LiftLoader';
import { Skeleton } from './ui/Skeleton';
import { SkeletonText } from './ui/SkeletonText';
import './WorkoutSheet.css';
import './ActiveWorkout.css';
import './WorkoutStarting.css';

/// Mirrors the active workout's header (minimize, the name over its status line, two actions, then the
/// line of set pips), its exercise strip band, and the first exercise's name beside its muscle, its two
/// actions and its set rows, so the real sheet replaces it without the title rewrapping or the content
/// below moving.
export function WorkoutStartingContent({ name, status = 'Starting workout…' }: {
  name: string;
  status?: string;
}) {
  return (
    <>
      <div className="workout-top-status-bar workout-starting-part" data-sheet-handle="">
        <div className="workout-top-row">
          <Skeleton className="workout-starting-icon" aria-hidden="true" />
          <div className="workout-top-heading">
            <h2 className="workout-top-title">{name}</h2>
            <span className="workout-starting-status" role="status"><LiftLoader size="sm" />{status}</span>
          </div>
          <div className="workout-top-actions" aria-hidden="true">
            <Skeleton className="workout-starting-icon" />
            <Skeleton className="workout-starting-icon" />
          </div>
        </div>
        <div className="workout-sets-progress" aria-hidden="true"><span className="set-pip-group"><i /></span></div>
      </div>
      <div className="workout-exercise-strip-container workout-starting-part" aria-hidden="true">
        <div className="workout-exercise-strip">
          {['78%', '64%', '86%'].map(name => (
            <span key={name} className="workout-starting-strip"><Skeleton className="workout-starting-strip-thumb" /><SkeletonText name={name} note="44%" /></span>
          ))}
        </div>
      </div>
      <div className="modal-body workout-body workout-starting-body workout-starting-part" aria-hidden="true">
        <div className="workout-starting-exercise">
          <div>
            <Skeleton className="workout-starting-heading" />
            <Skeleton className="workout-starting-heading second" />
            <Skeleton className="workout-starting-subtitle" />
          </div>
          <Skeleton className="workout-starting-muscle" />
        </div>
        <div className="workout-starting-pills">
          <Skeleton className="workout-starting-pill" />
          <Skeleton className="workout-starting-pill" />
        </div>
        {/* The first row is the one being logged: its fields are boxes, the rest are plain figures. */}
        {[0, 1, 2].map(row => (
          <div key={row} className={`workout-starting-row ${row === 0 ? 'current' : ''}`.trim()}>
            <Skeleton className="workout-starting-number" />
            <SkeletonText name="64%" note="44%" />
            <Skeleton className="workout-starting-value" />
            <Skeleton className="workout-starting-value" />
            <Skeleton className="skeleton-circle workout-starting-tick" />
          </div>
        ))}
      </div>
    </>
  );
}
