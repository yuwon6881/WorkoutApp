import type { Exercise } from '../types';
import { getExerciseCategory, informativeEquipment } from '../lib/exerciseCategory';
import { loadAdjustable } from '../lib/exerciseLoads';
import './ExerciseFacts.css';

/**
 * What an exercise trains and what it needs, as one line of text under its name: the main muscle, one
 * assisting muscle and a count of the rest, then the equipment and how the load is counted. [full] is
 * for a page about the exercise itself: it names every assisting muscle, and the category no heading gives.
 */
export function ExerciseFacts({ exercise, full = false }: { exercise: Exercise; full?: boolean }) {
  const muscles = exercise.secondaryMuscles ?? [];
  const [assisting, ...others] = full ? [muscles.join(', ')] : muscles;
  const equipment = informativeEquipment(exercise);
  return (
    <p className="exercise-facts">
      <span className="exercise-facts-muscles">
        <span className="exercise-facts-main">{exercise.muscle || 'Full body'}</span>
        {assisting && <>, {assisting}</>}
        {others.length > 0 && <> <span title={others.join(', ')}>+{others.length}</span></>}
      </span>
      {equipment && <span>{equipment}</span>}
      {loadAdjustable(exercise) && exercise.weightBasis === 'per_side' && <span>Per side</span>}
      {full && <span>{getExerciseCategory(exercise)}</span>}
      {exercise.isCustom && <span>{exercise.archived ? 'Deleted custom exercise' : 'Custom'}</span>}
    </p>
  );
}
