import type { DraftExercise, DraftSet, Exercise, SetPrescription, Template } from '../types';
import { templateToDraft } from './activeSlot';
import { summarizeSets } from './setSummary';
import { showSetCount } from './training';
import { estimateWorkoutMinutes } from './workoutEstimate';

export type NextWorkoutPlanRow = {
  key: string;
  exerciseId: string | null;
  name: string;
  /** Today's working sets in one sentence, as assistive tech reads it. */
  target: string | null;
  /** The same sets as the row draws them: the count and reps under the name, the load beside it. */
  sets: string | null;
  load: string | null;
};
export type NextWorkoutPlan = { minutes: number | null; rows: NextWorkoutPlanRow[]; more: number };

/// Pre-filled load labels by line id then set position, as the start preview shows them.
export type PlannedLoads = ReadonlyMap<string, readonly (string | null | undefined)[]>;

/// Today's working sets for one exercise, in the order the preview lists them: the first working
/// line as "120 kg × 2 · 4 sets", then what follows on other lines. A single following line with a
/// known load is named ("then 1 at 55 kg", adding its reps when they differ), since a bare "then 1
/// more" hides that the last set is pre-filled lighter; several lines, or one with no load, are
/// counted. The load is the one Start would pre-fill (or the printed load hint when the server has
/// none) and stays absent when unknown; the line is null when the day prescribes no working sets.
export function plannedWorkingTarget(exercise: DraftExercise, loads: readonly (string | null | undefined)[] | undefined, timed = false): string | null {
  return plannedWorkingSets(exercise, loads, timed)?.target ?? null;
}

/// The same sets for an editor's folded exercise ("4 sets of 6–8"), where an exercise may hold only
/// warm-ups or nothing yet.
export function plannedSetsLine(sets: readonly (SetPrescription | DraftSet)[], timed = false): string {
  const working = plannedWorkingSets({ sets }, undefined, timed);
  if (working?.sets) return working.sets;
  return sets.length > 0 ? `${sets.length} ${sets.length === 1 ? 'warm-up' : 'warm-ups'}` : 'No sets yet';
}

function plannedWorkingSets(exercise: { sets: readonly (SetPrescription | DraftSet)[] }, loads: readonly (string | null | undefined)[] | undefined, timed: boolean):
  Pick<NextWorkoutPlanRow, 'target' | 'sets' | 'load'> | null {
  const working = summarizeSets(exercise.sets, false, loads, timed).filter(line => !line.warmup);
  const first = working[0];
  if (!first) return null;
  const reps = first.target === '—' ? null : first.target;
  const count = showSetCount(first.count);
  const set = first.load && reps ? `${first.load} × ${reps}` : first.load ?? reps;
  const following = followingSets(working);
  return {
    target: `${set ? `${set} · ${count}` : count}${following}`,
    // "4 sets of 6–8" reads as speech; a target in words ("AMRAP") only follows the count.
    sets: `${reps ? /^\d/.test(reps) ? `${count} of ${reps}` : `${count}, ${reps}` : count}${following}`,
    load: first.load
  };
}

function followingSets(working: ReturnType<typeof summarizeSets>): string {
  const [first, next, ...others] = working;
  if (!next) return '';
  if (others.length > 0 || !next.load) return `, then ${working.slice(1).reduce((total, line) => total + line.count, 0)} more`;
  const reps = next.target === '—' || next.target === first.target ? null : next.target;
  return `, then ${next.count} at ${reps ? `${next.load} × ${reps}` : next.load}`;
}

/// The Overview hero's glimpse of the next workout: its estimated length at the planned rests and
/// its first few exercises, each with the working sets planned for today. History ("Last: …") lives
/// in the preview, where it is labelled; here it would read as today's target and contradict it.
export function nextWorkoutPlan(
  template: Template,
  loads: PlannedLoads | undefined,
  defaultRestSeconds: number,
  catalog: readonly Pick<Exercise, 'id' | 'trackingMode'>[] = [],
  shown = 5
): NextWorkoutPlan {
  const day = templateToDraft(template);
  const rows = day.exercises.slice(0, shown).map(exercise => ({
    key: exercise.lineId,
    exerciseId: exercise.exerciseId,
    name: exercise.sourceName,
    ...(plannedWorkingSets(exercise, loads?.get(exercise.lineId),
      catalog.some(item => item.id === exercise.exerciseId && item.trackingMode === 'duration'))
      ?? { target: null, sets: null, load: null })
  }));
  return {
    minutes: estimateWorkoutMinutes(day.exercises, defaultRestSeconds, catalog),
    rows,
    more: Math.max(0, day.exercises.length - rows.length)
  };
}
