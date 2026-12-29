import type { Exercise } from '../types';
import { informativeEquipment } from '../lib/exerciseCategory';
import './ExerciseFacts.css';

/**
 * What an exercise trains and what it needs, as text under its name in a list: the main muscle and the
 * equipment and nothing more, so every row keeps to one line and they can be compared at a glance.
 * [matchedMuscle] adds the assisting muscle a filter found it by, since the row would otherwise not say
 * why it is there. The exercise's own page says the rest (ExerciseHero.tsx).
 */
export function ExerciseFacts({ exercise, matchedMuscle }: { exercise: Exercise; matchedMuscle?: string }) {
  const assisting = (exercise.secondaryMuscles ?? []).find(muscle => muscle.toLowerCase() === matchedMuscle?.toLowerCase());
  const equipment = informativeEquipment(exercise);
  return (
    <span className="exercise-facts">
      <span className="exercise-facts-muscles">
        <span className="exercise-facts-main">{exercise.muscle || 'Full body'}</span>
        {assisting && <>, {assisting}</>}
      </span>
      {equipment && <span>{equipment}</span>}
      {exercise.isCustom && <span>{exercise.archived ? 'Deleted custom exercise' : 'Custom'}</span>}
    </span>
  );
}
