import type { DraftSet, SetPrescription } from '../types';
import { showTarget } from './training';
import { showTimedTarget } from './setDuration';

export type SetSummaryLine = { count: number; warmup: boolean; target: string; load: string | null };

/// The rest an exercise plans: its own, or the one its working sets were written with. Null when the
/// program states none and the account's default applies.
export function plannedRestSeconds(exercise: { restSeconds?: number | null; sets: readonly (SetPrescription | DraftSet)[] }): number | null {
  return exercise.restSeconds ?? (exercise.sets.find(set => !set.warmup) ?? exercise.sets[0])?.restSeconds ?? null;
}

/// Collapses consecutive sets that ask for the same thing into one "3 × 8–10 · 2 RIR" line (sets with a different known load stay apart), so a
/// read-only day reads like the printed program rather than a row per set.
export function summarizeSets(sets: readonly (SetPrescription | DraftSet)[], trackRir: boolean, loads: readonly (string | null | undefined)[] = [], timed = false): SetSummaryLine[] {
  const lines: SetSummaryLine[] = [];
  for (const [index, set] of sets.entries()) {
    const target = timed ? showTimedTarget(set) : showTarget(set, trackRir && !set.warmup);
    const serverLoad = loads[index];
    const load = serverLoad ?? (!set.warmup && set.loadText ? set.loadText.trim() : null);
    const previous = lines.at(-1);
    if (previous && previous.warmup === set.warmup && previous.target === target && previous.load === load) previous.count++;
    else lines.push({ count: 1, warmup: set.warmup, target, load });
  }
  return lines;
}
