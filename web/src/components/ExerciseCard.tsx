import { memo } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Exercise } from '../types';
import { muscleThumbTarget } from '../lib/muscleThumbTarget';
import { ExerciseFacts } from './ExerciseFacts';
import { GymAvailabilityBadge } from './GymAvailabilityBadge';
import { MuscleThumbUse } from './MuscleThumbSprite';

/// One movement in the library: the muscle it trains, its name and facts, and the last set logged
/// when the lifter trains it. The whole card opens its details.
/// The library holds hundreds, so a card is drawn again only when it says something else.
export const ExerciseCard = memo(function ExerciseCard({ exercise, last, matchedMuscle, onOpen }: {
  exercise: Exercise;
  last?: string | null;
  /** The muscle being filtered by, so a movement that only assists it says so. */
  matchedMuscle?: string;
  onOpen?: (exercise: Exercise) => void;
}) {
  return (
    <article className="panel exercise-card exercise-card-action" tabIndex={0} role="button" aria-label={`View ${exercise.name} details`}
      onClick={() => onOpen?.(exercise)}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen?.(exercise); } }}>
      <span className="exercise-card-thumb"><MuscleThumbUse muscle={muscleThumbTarget(exercise)} /></span>
      <div className="exercise-card-copy">
        <h3 className="exercise-card-title" title={exercise.name}>{exercise.name}</h3>
        {last ? <p className="exercise-card-last">{last}</p> : <ExerciseFacts exercise={exercise} matchedMuscle={matchedMuscle} />}
        <GymAvailabilityBadge exerciseId={exercise.id} compact passive />
      </div>
      <ChevronRight className="exercise-card-chevron" size={16} aria-hidden="true" />
    </article>
  );
});
