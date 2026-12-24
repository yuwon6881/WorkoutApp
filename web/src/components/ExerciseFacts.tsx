import type { Exercise } from '../types';
import { getExerciseCategory, informativeEquipment } from '../lib/exerciseCategory';
import { loadAdjustable } from '../lib/exerciseLoads';
import './ExerciseFacts.css';

/**
 * What an exercise trains and what it needs, as text under its name. In a list that is the main muscle
 * and the equipment and nothing more, so every row keeps to one line and they can be compared at a
 * glance; [matchedMuscle] adds the assisting muscle a filter found it by, since the row would
 * otherwise not say why it is there. [full] is for a page about the exercise itself: it names every
 * assisting muscle, how the load is counted, and the category no heading gives.
 */
export function ExerciseFacts({ exercise, full = false, matchedMuscle }: { exercise: Exercise; full?: boolean; matchedMuscle?: string }) {
  const muscles = exercise.secondaryMuscles ?? [];
  const assisting = full ? muscles.join(', ') : muscles.find(muscle => muscle.toLowerCase() === matchedMuscle?.toLowerCase());
  const equipment = informativeEquipment(exercise);
  return (
    <span className="exercise-facts">
      <span className="exercise-facts-muscles">
        <span className="exercise-facts-main">{exercise.muscle || 'Full body'}</span>
        {assisting && <>, {assisting}</>}
      </span>
      {equipment && <span>{equipment}</span>}
      {full && loadAdjustable(exercise) && exercise.weightBasis === 'per_side' && <span>Per side</span>}
      {full && <span>{getExerciseCategory(exercise)}</span>}
      {exercise.isCustom && <span>{exercise.archived ? 'Deleted custom exercise' : 'Custom'}</span>}
    </span>
  );
}
