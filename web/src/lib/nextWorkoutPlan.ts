import type { DraftExercise, Exercise, Template } from '../types';
import { templateToDraft } from './activeSlot';
import { summarizeSets } from './setSummary';
import { showSetCount } from './training';
import { estimateWorkoutMinutes } from './workoutEstimate';

export type NextWorkoutPlanRow = { key: string; name: string; target: string | null };
export type NextWorkoutPlan = { minutes: number | null; rows: NextWorkoutPlanRow[]; more: number };

/// Pre-filled load labels by line id then set position, as the start preview shows them.
export type PlannedLoads = ReadonlyMap<string, readonly (string | null | undefined)[]>;

/// Today's working sets for one exercise, in the order the preview lists them: the first working
/// line as "120 kg × 2 · 4 sets", then how many working sets follow on other lines. The load is the
/// one Start would pre-fill (or the printed load hint when the server has none) and stays absent when
/// unknown; the line is null when the day prescribes no working sets.
export function plannedWorkingTarget(exercise: DraftExercise, loads: readonly (string | null | undefined)[] | undefined, timed = false): string | null {
  const working = summarizeSets(exercise.sets, false, loads, timed).filter(line => !line.warmup);
  const first = working[0];
  if (!first) return null;
  const reps = first.target === '—' ? null : first.target;
  const set = first.load && reps ? `${first.load} × ${reps}` : first.load ?? reps;
  const counted = set ? `${set} · ${showSetCount(first.count)}` : showSetCount(first.count);
  const following = working.slice(1).reduce((total, line) => total + line.count, 0);
  return following > 0 ? `${counted}, then ${following} more` : counted;
}

/// The Overview hero's glimpse of the next workout: its estimated length at the planned rests and
/// its first few exercises, each with the working sets planned for today. History ("Last: …") lives
/// in the preview, where it is labelled; here it would read as today's target and contradict it.
export function nextWorkoutPlan(
  template: Template,
  loads: PlannedLoads | undefined,
  defaultRestSeconds: number,
  catalog: readonly Pick<Exercise, 'id' | 'trackingMode'>[] = [],
  shown = 3
): NextWorkoutPlan {
  const day = templateToDraft(template);
  const rows = day.exercises.slice(0, shown).map(exercise => ({
    key: exercise.lineId,
    name: exercise.sourceName,
    target: plannedWorkingTarget(exercise, loads?.get(exercise.lineId),
      catalog.some(item => item.id === exercise.exerciseId && item.trackingMode === 'duration'))
  }));
  return {
    minutes: estimateWorkoutMinutes(day.exercises, defaultRestSeconds, catalog),
    rows,
    more: Math.max(0, day.exercises.length - rows.length)
  };
}
