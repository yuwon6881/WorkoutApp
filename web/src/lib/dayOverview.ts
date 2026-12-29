import type { DraftWorkout } from '../types';
import { ownBlockName } from './blockNames';
import type { PlannedMuscleCredit } from './programMuscles';

/// Where a program day stands, in a few words: its week, then whatever its block, phase and focus are
/// called beyond a number. A workout of its own belongs to no week, so it says at most its focus.
export function dayContext(day: Pick<DraftWorkout, 'week' | 'block' | 'phase' | 'focus'>): string {
  const names = [ownBlockName(day.block ?? ''), day.phase?.trim() ?? '', day.focus?.trim() ?? ''];
  const seen = new Set<string>();
  const own = names.filter(name => {
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return [...(day.block?.trim() ? [`Week ${day.week}`] : []), ...own].join(' · ');
}

/// The busiest muscles, which get a row each, and the ones that follow. One muscle over the limit takes
/// the line that saying "and one more" would have taken.
export function rankMuscles(muscles: readonly PlannedMuscleCredit[], rows = 5): { ranked: PlannedMuscleCredit[]; rest: PlannedMuscleCredit[] } {
  const shown = muscles.length <= rows + 1 ? muscles.length : rows;
  return { ranked: muscles.slice(0, shown), rest: muscles.slice(shown) };
}

/// A bar's length against the busiest muscle, never so short that it reads as nothing.
export const muscleShare = (sets: number, peak: number): number => peak > 0 ? Math.max(4, Math.round(sets / peak * 100)) : 0;

/// How deep a muscle is drawn, from 40% to full accent, the same on the body and on its line in a list.
export const muscleDepth = (sets: number, peak: number): number => Math.round(40 + 60 * (peak > 0 ? sets / peak : 0));

/// "8–10 · 2 RIR" as what to do and how hard, so the first can lead.
export function splitTarget(target: string): { reps: string; effort: string | null } {
  const at = target.indexOf(' · ');
  return at < 0 ? { reps: target, effort: null } : { reps: target.slice(0, at), effort: target.slice(at + 3) };
}

/// Past this many sets a mark each would be a hairline, so one bar stands for all of them.
export const MAX_SET_MARKS = 6;
