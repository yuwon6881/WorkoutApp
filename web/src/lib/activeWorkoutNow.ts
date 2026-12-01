import type { Session } from '../types';

export type ActiveWorkoutStep = { index: number; step: string; allDone: boolean };

/// Where an open workout stands for the Overview's in-progress card. It counts working sets only,
/// as the header's "n of m sets done" and the logger's Finish do: a warm-up left unticked is
/// optional, so it never holds the card on that exercise or keeps "Ready to finish" away.
/// A warm-up is named only while the exercise has no working set logged yet.
export function activeWorkoutStep(session: Session): ActiveWorkoutStep | null {
  if (session.exercises.length === 0) return null;
  const open = session.exercises.findIndex(exercise => exercise.sets.some(set => !set.warmup && !set.done));
  if (open < 0) return { index: 0, step: 'Every set logged', allDone: true };
  const working = session.exercises[open].sets.filter(set => !set.warmup);
  const next = working.findIndex(set => !set.done);
  const warmingUp = next === 0 && session.exercises[open].sets.some(set => set.warmup && !set.done);
  return { index: open, step: warmingUp ? 'Warm-up' : `Set ${next + 1} of ${working.length}`, allDone: false };
}
