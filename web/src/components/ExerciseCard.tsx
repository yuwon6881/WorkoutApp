import { ChevronRight } from 'lucide-react';
import type { Exercise } from '../types';
import { muscleThumbTarget } from '../lib/muscleThumbTarget';
import { ExerciseFacts } from './ExerciseFacts';
import { GymAvailabilityBadge } from './GymAvailabilityBadge';
import { MuscleThumbUse } from './MuscleThumbSprite';

/// One movement in the library: the muscle it trains, its name and facts, and the last set logged
/// when the lifter trains it. The whole card opens its details.
export function ExerciseCard({ exercise, last, onOpen }: {
  exercise: Exercise;
  last?: string | null;
  onOpen?: (exercise: Exercise) => void;
}) {
  return (
    <article className="panel exercise-card exercise-card-action" tabIndex={0} role="button" aria-label={`View ${exercise.name} details`}
      onClick={() => onOpen?.(exercise)}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen?.(exercise); } }}>
      <span className="exercise-card-thumb"><MuscleThumbUse muscle={muscleThumbTarget(exercise)} /></span>
      <div className="exercise-card-copy">
        <h3 className="exercise-card-title" title={exercise.name}>{exercise.name}</h3>
        {last ? <p className="exercise-card-last">{last}</p> : <ExerciseFacts exercise={exercise} />}
        <GymAvailabilityBadge exerciseId={exercise.id} compact passive />
      </div>
      <ChevronRight className="exercise-card-chevron" size={16} aria-hidden="true" />
    </article>
  );
}
