import type { DraftWorkout, Exercise, ProgramDraft } from '../types';
import { recurrenceProblems } from './recurrenceIssues';
import { validateDraftWorkout, validateName } from './validation';

/// The control that settles a problem in a program: its name, a day's name, its first exercise or its
/// links, or the exercise that has the problem.
export type ProgramProblem = { field: 'program-name' }
  | { field: 'name' | 'add' | 'repeats'; workoutLineId: string }
  | { field: 'library'; workoutLineId: string; exerciseLineId: string };

const dayProblem = (day: DraftWorkout, catalog: readonly Exercise[]): ProgramProblem | null => {
  if (validateName(day.name, 'Workout name')) return { field: 'name', workoutLineId: day.lineId };
  if (day.isRestDay) return null;
  if (day.exercises.length === 0) return { field: 'add', workoutLineId: day.lineId };
  const exercise = day.exercises.find(item => !item.exerciseId || validateDraftWorkout({ ...day, exercises: [item] }, catalog, true));
  if (exercise) return { field: 'library', workoutLineId: day.lineId, exerciseLineId: exercise.lineId };
  return validateDraftWorkout(day, catalog, true) ? { field: 'name', workoutLineId: day.lineId } : null;
};

/// Where the first problem of a new program stands, in the order it is read. The message says what is
/// wrong; this is what lets the builder open the right week, day and exercise.
export function firstProgramProblem(draft: ProgramDraft, catalog: readonly Exercise[]): ProgramProblem | null {
  if (validateName(draft.programName, 'Program name')) return { field: 'program-name' };
  for (const day of draft.workouts) {
    const problem = dayProblem(day, catalog);
    if (problem) return problem;
  }
  const linked = recurrenceProblems(draft)[0]?.dayIds[0];
  return linked ? { field: 'repeats', workoutLineId: linked } : null;
}
