import type { DraftWorkout, ImportDraft } from '../types';
import { ensureStructureIds, groupWeeks, renumberDraft } from './importDraftWeeks';
import { MAX_DAYS_PER_WEEK } from './programLimits';

/// A review item the lifter can settle on the spot, without opening the day it points at.
export type AttentionFix =
  /// The document's own week numbers skip; the weeks it does have are numbered in a row.
  | { kind: 'close-gap' }
  /// The program really runs on a longer cycle, so its weeks keep all their days.
  | { kind: 'keep-days'; days: number }
  /// The source contradicts itself and the lifter wants both instructions left as they are.
  | { kind: 'keep-written'; keys: string[] }
  /// Links that cannot be told apart are removed, so those exercises change only when picked.
  | { kind: 'unlink'; role: string; dayIds: string[] };

export const FIX_LABELS: Record<AttentionFix['kind'], string> = {
  'close-gap': 'Close the gap',
  'keep-days': 'Keep these weeks',
  'keep-written': 'Keep as written',
  unlink: 'Remove link'
};

export function fixLabel(fix: AttentionFix): string {
  return fix.kind === 'keep-days' ? `Keep ${fix.days}-day weeks` : FIX_LABELS[fix.kind];
}

/// The longest week in the draft, when a program may still keep a week that long.
export function longestWeek(days: readonly DraftWorkout[]): number | null {
  const counts = new Map<number, number>();
  for (const day of days) counts.set(day.week, (counts.get(day.week) ?? 0) + 1);
  const longest = Math.max(0, ...counts.values());
  return longest > 7 && longest <= MAX_DAYS_PER_WEEK ? longest : null;
}

export function applyAttentionFix(draft: ImportDraft, fix: AttentionFix): ImportDraft {
  switch (fix.kind) {
    case 'close-gap': {
      const identified = ensureStructureIds(draft);
      return renumberDraft(identified, groupWeeks(identified));
    }
    case 'keep-days':
      return { ...draft, sourceWeekDays: fix.days };
    case 'keep-written':
      return { ...draft, keptIssues: [...new Set([...draft.keptIssues ?? [], ...fix.keys])] };
    case 'unlink': {
      const days = new Set(fix.dayIds);
      return {
        ...draft,
        workouts: draft.workouts.map(day => days.has(day.lineId) ? {
          ...day,
          exercises: day.exercises.map(exercise => exercise.repeatRole?.trim() === fix.role ? { ...exercise, repeatRole: null } : exercise)
        } : day)
      };
    }
  }
}
