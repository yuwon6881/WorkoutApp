import type { LoggedSet, SessionExercise, SetPrescription } from '../types';

/// Mirrors the server's SetTechniques: a prescribed intensity technique, read from the set notes
/// the builder and a program document write. Partials shorten the range and myo-reps and drop sets add reps
/// after little or no rest; pause and tempo sets (a slow lowering) change the movement. These sets are real work but not straight-set strength. They never
/// announce a record or count against one. Failure/AMRAP stays a straight set.
export type SetTechnique = 'dropset' | 'myoreps' | 'lengthenedPartials' | 'integratedPartials' | 'partials' | 'pause' | 'tempo';

const PATTERNS: Array<[SetTechnique, RegExp]> = [
  ['dropset', /\bdrop\s?sets?\b/i],
  ['myoreps', /\bmyo[- ]?reps?\b/i],
  ['lengthenedPartials', /\b(?:lengthened|long[- ]length)\s+partials?\b/i],
  ['integratedPartials', /\bintegrated\s+partials?\b/i],
  ['partials', /\bpartials?\b|\bhalf[- ]?rom\b|\bhalf\s+reps?\b/i],
  ['pause', /\bpause set\b/i],
  ['tempo', /\btempo set\b/i]
];

const CLAUSE_SPLIT = /[,;.\n—–]+/;
const NEGATED_PREFIX = /\b(?:no|not|never|avoid(?:ing)?|without|don['’]t|do\s+not|skip(?:ping)?)\s+(?:(?:a|an|the|any|doing|using|do|use|more|extra|added|lengthened|long[- ]length|integrated)\s+)*$/i;

function hasUnnegatedMatch(clause: string, pattern: RegExp): boolean {
  const global = new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`);
  for (const match of clause.matchAll(global)) {
    if (!NEGATED_PREFIX.test(clause.slice(0, match.index))) return true;
  }
  return false;
}

export function setTechnique(prescription: Pick<SetPrescription, 'notes' | 'warmup'> | null | undefined): SetTechnique | null {
  if (!prescription || prescription.warmup || !prescription.notes) return null;
  const clauses = prescription.notes.split(CLAUSE_SPLIT).map(clause => clause.trim()).filter(Boolean);
  return PATTERNS.find(([, pattern]) => clauses.some(clause => hasUnnegatedMatch(clause, pattern)))?.[0] ?? null;
}

/// Whether a logged set may count as straight-set strength: a warm-up never does, and neither
/// does a set its prescription gave a technique. Looks up the prescription by the set's place in
/// `exercise.sets` when provided, so a stale `set.position` never reads the wrong row.
export function isStrengthSet(
  exercise: Pick<SessionExercise, 'prescription'> & { sets?: ReadonlyArray<Pick<LoggedSet, 'id'>> },
  set: Pick<LoggedSet, 'position' | 'warmup'> & { id?: string }
): boolean {
  const index = exercise.sets
    ? exercise.sets.findIndex(item => item === set || (set.id !== undefined && item.id === set.id))
    : -1;
  const plan = exercise.prescription[index >= 0 ? index : set.position];
  return !set.warmup && setTechnique(plan) === null;
}
