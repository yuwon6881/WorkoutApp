import { useId } from 'react';
import { Clock3, Trophy } from 'lucide-react';
import type { SessionExercise, Unit } from '../types';
import { formatExercisePrBadge, formatSetPrTag } from '../lib/livePr';
import { setSummary } from '../lib/workoutLogging';
import { showActualRir } from '../lib/training';
import { useTrackRir } from '../lib/trackRir';
import { Skeleton } from './ui/Skeleton';
import { SkeletonText } from './ui/SkeletonText';
import './SessionExerciseList.css';

function SessionExerciseCard({ exercise, order, unit, trackRir, onOpen }: {
  exercise: SessionExercise;
  order: number;
  unit: Unit;
  trackRir: boolean;
  onOpen?: () => void;
}) {
  const done = exercise.sets.filter(set => set.done);
  const working = done.filter(set => !set.warmup).length;
  return (
    <li className={`session-exercise${onOpen ? ' session-exercise-action' : ''}`.trim()}
      tabIndex={onOpen ? 0 : undefined}
      role={onOpen ? 'button' : undefined}
      aria-label={onOpen ? `View ${exercise.name} details` : undefined}
      onClick={onOpen}
      onKeyDown={onOpen ? event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(); } } : undefined}>
      <div className="session-exercise-header">
        <span className="session-exercise-order" aria-hidden="true">{order}</span>
        <div className="session-exercise-title">
          <h4>{exercise.name}</h4>
          <span className="session-exercise-subtitle">{working} working {working === 1 ? 'set' : 'sets'}</span>
        </div>
        {exercise.isPr && <span className="pill pill-accent pr-exercise-badge"
          title={exercise.prKind === 'reps' ? 'Same-load rep personal record'
            : exercise.prKind === 'both' ? 'Estimated 1-rep max and rep personal record'
              : 'Estimated 1-rep max personal record'}>
          <Trophy size={12} aria-hidden="true" />
          <span>{formatExercisePrBadge(exercise, unit)}</span>
        </span>}
      </div>
      <ol className="session-summary-sets">
        {done.map((set, index) => {
          const number = done.slice(0, index + 1).filter(item => item.warmup === set.warmup).length;
          const effort = showActualRir(set.rir, set.rpe);
          const isTimed = set.durationSeconds != null;
          return <li key={set.id} className={`${set.warmup ? 'is-warmup' : ''}${set.isPr ? ' pr-set-row' : ''}`.trim() || undefined}>
            <span className="session-set-label">{set.warmup ? `Warm-up ${number}` : `Set ${number}`}</span>
            <span className="session-set-target">
              {isTimed && <Clock3 size={13} aria-hidden="true" className="session-set-timer-icon" />}
              <strong>{setSummary(exercise, set, unit)}</strong>
              {set.isPr && <span className="pill pill-accent pr-set-tag" title={set.prKind === 'e1rm' ? 'Estimated 1-rep max personal record' : undefined}>
                <Trophy size={10} aria-hidden="true" />
                <span className="pr-set-tag-text">{formatSetPrTag(set)}</span>
              </span>}
            </span>
            <div className="session-set-tags">
              {trackRir && effort !== '—' && <span className="session-set-effort">{effort}</span>}
            </div>
          </li>;
        })}
      </ol>
      {exercise.note && <p className="session-summary-note">{exercise.note}</p>}
    </li>
  );
}

/// Each logged exercise with its sets in the order they were done; nothing is shown for a set that
/// was never logged.
export function SessionExerciseList({ exercises, unit, loading, heading = 'Exercises', showCount = true, onExercise }: {
  exercises: SessionExercise[];
  unit: Unit;
  loading: boolean;
  heading?: string;
  showCount?: boolean;
  onExercise?: (exercise: SessionExercise) => void;
}) {
  const headingId = useId();
  const trackRir = useTrackRir();
  const logged = exercises.filter(exercise => exercise.sets.some(set => set.done));
  return (
    <section className="session-section" aria-labelledby={headingId}>
      <div className="session-section-heading">
        <h3 id={headingId}>{heading}</h3>
        {!loading && showCount && <span className="session-section-count">{logged.length}</span>}
      </div>
      {loading ? (
        <div className="session-exercises" aria-busy="true" aria-label="Loading exercises">
          {[0, 1].map(index => <div className="session-exercise" key={index} aria-hidden="true">
            <div className="session-exercise-header"><Skeleton className="skeleton-circle session-order-skeleton" /><SkeletonText name="46%" note="24%" /></div>
            <div className="session-summary-sets session-sets-skeleton">{[0, 1, 2].map(row => <SkeletonText key={row} name="38%" note={null} />)}</div>
          </div>)}
        </div>
      ) : (
        <ol className="session-exercises">
          {logged.map((exercise, index) => <SessionExerciseCard key={exercise.id} exercise={exercise}
            order={index + 1} unit={unit} trackRir={trackRir} onOpen={onExercise ? () => onExercise(exercise) : undefined} />)}
        </ol>
      )}
    </section>
  );
}
