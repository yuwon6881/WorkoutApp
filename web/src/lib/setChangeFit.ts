import type { DraftSet } from '../types';
import { MAX_SETS_PER_EXERCISE } from './programLimits';
import { setTechnique } from './setTechnique';
import { isAmrapNote } from './setTypes';

export type SetChange = {
  /// Indices removed, in the order they apply to a copy of the other occurrence's sets.
  removed: number[];
  /// For each removal, every other position whose removal would have left the same list. Sets
  /// carry no identity in a draft, so a removal among identical rows is only safe to repeat on a
  /// target whose rows at those positions are identical too.
  ties?: number[][];
  patches: { index: number; patch: Partial<DraftSet> }[];
  appended: DraftSet[];
};

/// A set's job within its exercise, mirrored by `PrescriptionDelta.Kind` on the server: a change
/// only travels to a set holding the same job at the same place among sets of that job.
export function setRole(set: Pick<DraftSet, 'warmup' | 'notes'>): string {
  if (set.warmup) return 'warmup';
  const technique = setTechnique({ warmup: false, notes: set.notes });
  if (technique) return technique;
  const notes = set.notes ?? '';
  if (isAmrapNote(notes)) return 'amrap';
  if (/\btop\s?set\b/i.test(notes)) return 'top';
  if (/\bback[- ]?off\b/i.test(notes)) return 'backoff';
  return 'working';
}

/// Fields a program progresses week to week. A target that plans its own value is keeping its
/// progression, so a changed value is carried only where the target still shares the old one.
export const PROGRESSION_FIELDS = ['repMin', 'repMax', 'repsText', 'loadText', 'targetRpe', 'rir'] as const satisfies readonly (keyof DraftSet)[];
const progression = new Set<string>(PROGRESSION_FIELDS);

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function holdsSameRole(source: string[], target: string[], index: number): boolean {
  if (index >= source.length || index >= target.length || source[index] !== target[index]) return false;
  const ordinal = (roles: string[]) => roles.slice(0, index).filter(role => role === roles[index]).length;
  return ordinal(source) === ordinal(target);
}

/// Whether the set change lines up with the target's sets: every removed and patched position
/// must hold a set of the same job, and a tied removal must not pick between different rows.
export function setChangeFits(source: DraftSet[], target: DraftSet[], change: SetChange): boolean {
  const a = source.map(setRole);
  const b = target.map(setRole);
  const rows = [...target];
  for (let step = 0; step < change.removed.length; step++) {
    const index = change.removed[step];
    if (rows.length <= 1 || !holdsSameRole(a, b, index)) return false;
    const ties = change.ties?.[step] ?? [];
    if (ties.some(tie => tie >= rows.length || !sameValue(rows[tie], rows[index]))) return false;
    a.splice(index, 1);
    b.splice(index, 1);
    rows.splice(index, 1);
  }
  return change.patches.every(({ index }) => holdsSameRole(a, b, index)) && rows.length + change.appended.length <= MAX_SETS_PER_EXERCISE;
}

export type AppliedSets = { sets: DraftSet[]; keptOwn: number };

/// Applies a fitting change. A progression field the target plans differently from the source's
/// original is left alone and counted, so week 3's four reps are not flattened to week 1's six.
export function applySetChange(source: DraftSet[], target: DraftSet[], change: SetChange): AppliedSets {
  const original = [...source];
  const next = target.map(set => ({ ...set }));
  for (const index of change.removed) {
    original.splice(index, 1);
    next.splice(index, 1);
  }
  let keptOwn = 0;
  for (const { index, patch } of change.patches) {
    const carried: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(patch)) {
      const own = progression.has(key) && !sameValue(next[index][key as keyof DraftSet], original[index]?.[key as keyof DraftSet]);
      if (own) keptOwn++;
      else carried[key] = value;
    }
    next[index] = { ...next[index], ...carried } as DraftSet;
  }
  for (const added of change.appended) next.push({ ...added });
  return { sets: next, keptOwn };
}
