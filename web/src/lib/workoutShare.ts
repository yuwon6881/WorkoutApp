import type { Session } from '../types';

/// The share of a session's working sets already logged, from 0 to 1 (0 with none planned).
export function loggedWorkingShare(session: Session): number {
  const working = session.exercises.flatMap(exercise => exercise.sets).filter(set => !set.warmup);
  return working.length ? working.filter(set => set.done).length / working.length : 0;
}

export type ExerciseSetCount = { id: string; done: number; total: number };

/// Each exercise's working sets, logged and planned, in session order: the pips under the header.
export function exerciseSetCounts(session: Session): ExerciseSetCount[] {
  return session.exercises.map(exercise => {
    const working = exercise.sets.filter(set => !set.warmup);
    return { id: exercise.id, done: working.filter(set => set.done).length, total: working.length };
  });
}
