import type { Exercise, SessionExercise } from '../types';
import { exercisesNotTraining, getPlannedMuscleCredits, type PlannedMuscleSummary } from './programMuscles';

type TrainedExercise = Pick<SessionExercise, 'exerciseId' | 'name' | 'sets'>;

/// A session's exercise as the muscle map reads one: its catalog link, its name and the sets done.
const asDone = (exercise: TrainedExercise) => ({
  exerciseId: exercise.exerciseId,
  sourceName: exercise.name,
  sets: exercise.sets.filter(set => set.done).map(set => ({ warmup: set.warmup }))
});

/**
 * The muscles a finished session trained. Only logged working sets earn credit, with the same
 * primary/secondary weights the Muscles map and program previews use, so one session reads the
 * same here as it does inside its week.
 */
export function getSessionMuscleCredits(exercises: TrainedExercise[], catalog: Exercise[]): PlannedMuscleSummary {
  return getPlannedMuscleCredits(exercises.map(asDone), catalog);
}

/// The logged exercises that step back while a muscle is chosen, by the rule a planned day uses.
export function sessionExercisesNotTraining(
  exercises: (TrainedExercise & Pick<SessionExercise, 'id'>)[],
  muscle: string | null,
  catalog: Exercise[]
): ReadonlySet<string> | null {
  return exercisesNotTraining(exercises.map(exercise => ({ ...asDone(exercise), lineId: exercise.id })), muscle, catalog);
}
