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
/// line as "120 kg × 2 · 4 sets", then what follows on other lines. A single following line with a
/// known load is named ("then 1 at 55 kg", adding its reps when they differ), since a bare "then 1
/// more" hides that the last set is pre-filled lighter; several lines, or one with no load, are
/// counted. The load is the one Start would pre-fill (or the printed load hint when the server has
/// none) and stays absent when unknown; the line is null when the day prescribes no working sets.
export function plannedWorkingTarget(exercise: DraftExercise, loads: readonly (string | null | undefined)[] | undefined, timed = false): string | null {
  const working = summarizeSets(exercise.sets, false, loads, timed).filter(line => !line.warmup);
  const first = working[0];
  if (!first) return null;
  const reps = first.target === '—' ? null : first.target;
  const set = first.load && reps ? `${first.load} × ${reps}` : first.load ?? reps;
  const counted = set ? `${set} · ${showSetCount(first.count)}` : showSetCount(first.count);
  const rest = working.slice(1);
  const next = rest[0];
  if (!next) return counted;
  if (rest.length === 1 && next.load) {
    const nextReps = next.target === '—' || next.target === first.target ? null : next.target;
    return `${counted}, then ${next.count} at ${nextReps ? `${next.load} × ${nextReps}` : next.load}`;
  }
  return `${counted}, then ${rest.reduce((total, line) => total + line.count, 0)} more`;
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
