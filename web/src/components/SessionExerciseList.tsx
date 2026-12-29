import { useId } from 'react';
import { ChevronRight, Trophy } from 'lucide-react';
import type { Exercise, SessionExercise, Unit } from '../types';
import { exerciseRecord, formatExercisePr, recordLabel } from '../lib/livePr';
import { lineThumbMuscle } from '../lib/muscleThumbTarget';
import { LoggedSetList } from './LoggedSetList';
import { MuscleThumb } from './MuscleThumb';
import { Skeleton } from './ui/Skeleton';
import { SkeletonText } from './ui/SkeletonText';
import './SessionExerciseList.css';

function SessionExerciseRow({ exercise, muscle, unit, onOpen }: {
  exercise: SessionExercise;
  muscle: string | null;
  unit: Unit;
  onOpen?: () => void;
}) {
  const working = exercise.sets.filter(set => set.done && !set.warmup).length;
  return (
    <li className={`session-exercise${onOpen ? ' session-exercise-action' : ''}`.trim()}
      tabIndex={onOpen ? 0 : undefined}
      role={onOpen ? 'button' : undefined}
      aria-label={onOpen ? `View ${exercise.name} details` : undefined}
      onClick={onOpen}
      onKeyDown={onOpen ? event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(); } } : undefined}>
      <MuscleThumb muscle={muscle ?? ''} shade={1} aspect={1} className="session-exercise-thumb" />
      <div className="session-exercise-title">
        <h4>{exercise.name}</h4>
        <span className="session-exercise-subtitle">{working} working {working === 1 ? 'set' : 'sets'}</span>
        {exercise.isPr && <span className="session-exercise-best" title={recordLabel(exercise, exerciseRecord(exercise))}>
          <Trophy size={14} aria-hidden="true" />
          <span className="sr-only">Personal best:</span>
          <span>{formatExercisePr(exercise, unit)}</span>
        </span>}
      </div>
      {onOpen && <ChevronRight size={18} className="session-exercise-chevron" aria-hidden="true" />}
      <LoggedSetList exercise={exercise} unit={unit} />
      {exercise.note && <p className="session-summary-note">{exercise.note}</p>}
    </li>
  );
}

/// Each logged exercise with its sets in the order they were done; nothing is shown for a set that
/// was never logged. A row opens the exercise, so its thumbnail, name and sets are one target.
export function SessionExerciseList({ exercises, library = [], unit, loading, onExercise }: {
  exercises: SessionExercise[];
  /** The exercise library, which decides the muscle a row's thumbnail shows. */
  library?: Exercise[];
  unit: Unit;
  loading: boolean;
  onExercise?: (exercise: SessionExercise) => void;
}) {
  const headingId = useId();
  const logged = exercises.filter(exercise => exercise.sets.some(set => set.done));
  return (
    <section className="session-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Exercises</h3>
      {loading ? (
        <div className="session-exercises" aria-busy="true" aria-label="Loading exercises">
          {[0, 1].map(index => <div className="session-exercise" key={index} aria-hidden="true">
            <Skeleton className="session-exercise-thumb" />
            <div className="session-exercise-title"><SkeletonText name="46%" note="28%" /></div>
            <div className="session-summary-sets session-sets-skeleton">
              {['52%', '46%', '50%'].map(width => <Skeleton key={width} className="session-set-skeleton" style={{ width }} />)}
            </div>
          </div>)}
        </div>
      ) : (
        <ol className="session-exercises">
          {logged.map(exercise => <SessionExerciseRow key={exercise.id} exercise={exercise}
            muscle={lineThumbMuscle(exercise.name, library.find(item => item.id === exercise.exerciseId))}
            unit={unit} onOpen={onExercise ? () => onExercise(exercise) : undefined} />)}
        </ol>
      )}
    </section>
  );
}
