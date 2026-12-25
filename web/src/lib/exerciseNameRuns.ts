export type ExerciseNameRun = { name: string; count: number };

/// A day's exercise names with repeats told once. A program often prints one lift as two lines (a top
/// set, then its back-off sets), and naming it twice in a row reads as a mistake.
export function exerciseNameRuns(names: readonly string[]): ExerciseNameRun[] {
  const runs = new Map<string, ExerciseNameRun>();
  for (const name of names) {
    const key = name.trim().toLowerCase();
    const run = runs.get(key);
    if (run) run.count++;
    else runs.set(key, { name, count: 1 });
  }
  return [...runs.values()];
}

/// How many of the day's exercises the names left out stand for, so what is shown and "+N more"
/// always add up to the count beside them.
export const hiddenExercises = (runs: readonly ExerciseNameRun[], shown: number): number =>
  runs.slice(shown).reduce((total, run) => total + run.count, 0);
