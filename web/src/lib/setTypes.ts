import type { DraftSet } from '../types';
import { setTechnique } from './setTechnique';

export type SetType = 'normal' | 'warmup' | 'dropset' | 'amrap' | 'myoreps' | 'partials' | 'lengthenedPartials' | 'integratedPartials' | 'pause' | 'tempo';

export const setTypeOptions = [
  { value: 'normal', label: 'Normal set' },
  { value: 'warmup', label: 'Warm-up' },
  { value: 'dropset', label: 'Drop set' },
  { value: 'amrap', label: 'Failure / AMRAP' },
  { value: 'myoreps', label: 'Myo-reps' },
  { value: 'partials', label: 'Partial reps' },
  { value: 'lengthenedPartials', label: 'Lengthened partials' },
  { value: 'integratedPartials', label: 'Integrated partials' },
  { value: 'pause', label: 'Pause set' },
  { value: 'tempo', label: 'Tempo set' }
];

const PARTIAL_TECHNIQUE_LABELS: Partial<Record<SetType, string>> = {
  partials: 'Partial reps',
  lengthenedPartials: 'Lengthened partials',
  integratedPartials: 'Integrated partials'
};

const AMRAP_CLAUSE = /[,;.\n—–/]+/;
const AMRAP_WORD = /\b(?:amrap|failure)\b/gi;
const CAUTION_BEFORE = /\b(?:close|near(?:ly|ing)?|almost|approach(?:ing)?|short\s+of|shy\s+of|reps?\s+of|from|before|no|not|never|avoid(?:ing)?|without|rather\s+than|instead\s+of|cannot|[a-z]+n['’]t)\s+(?:(?:to|you|we|go(?:ing)?|get(?:ting)?|train(?:ing)?|tak(?:e|ing)|push(?:ing)?|work(?:ing)?|reach(?:ing)?|hit(?:ting)?|quite|all\s+the\s+way|be|it|this|these|any|every|each|sets?|the|a|an|muscular|muscle|mechanical|technical|form|concentric|positive|complete|total|true|absolute|momentary)\s+)*$/i;
const CAUTION_AFTER = /^\s+(?:(?:is|was)\s+not\b|not\s+(?:needed|required|necessary|allowed|the\s+goal)\b|isn['’]t\b|should\s+(?:not\s+)?be\s+avoided\b)/i;

/// Mirrors `PrescriptionDelta.IsAmrap` on the server: positive AMRAP or to-failure instructions
/// count as AMRAP, while cautions ("2 reps shy of failure", "close to failure", "not to failure") do not.
export function isAmrapNote(notes: string | null | undefined): boolean {
  if (!notes) return false;
  for (const raw of notes.split(AMRAP_CLAUSE)) {
    const clause = raw.trim();
    if (!clause) continue;
    for (const match of clause.matchAll(AMRAP_WORD)) {
      if (!CAUTION_BEFORE.test(clause.slice(0, match.index)) && !CAUTION_AFTER.test(clause.slice(match.index + match[0].length))) {
        return true;
      }
    }
  }
  return false;
}

export function getSetType(set: DraftSet): SetType {
  if (set.warmup) return 'warmup';
  // The technique comes first, read by the server's own patterns: a partial, myo-rep, or drop set
  // taken to failure is still progressed and compared as that technique, not as a straight AMRAP set.
  const technique = setTechnique(set);
  if (technique) return technique;
  if (isAmrapNote(set.notes)) return 'amrap';
  return 'normal';
}

export function partialTechniqueLabel(set: DraftSet): string | null {
  const label = PARTIAL_TECHNIQUE_LABELS[getSetType(set)];
  if (!label) return null;
  const notes = set.notes ?? '';
  const technique = /(?:lengthened|long[- ]length|integrated)?\s*partials?(?:\s+reps?)?|half[- ]?rom|half\s+reps?/i.exec(notes);
  const qualifier = technique && notes.slice(technique.index + technique[0].length).match(/^\s*(\([^)]{1,120}\))/)?.[1];
  return qualifier ? `${label} ${qualifier}` : label;
}

/// An AMRAP set the source printed without a rep count ("AMRAP", "Max reps"). Its stored rep
/// bounds are only a placeholder, so the review shows no rep target for it.
export function hasOpenReps(set: DraftSet): boolean {
  return getSetType(set) === 'amrap' && !!set.repsText?.trim() && !/\d/.test(set.repsText);
}

export function cleanTechniqueNotes(notes: string | null): string | null {
  if (!notes) return null;
  const cleaned = notes
    .replace(/(?:^|\s*—\s*|\s*,\s*)(?:Pause set|Tempo set|Dropset|Drop set|To failure \/ AMRAP|AMRAP|Failure|Myo-reps|Myoreps|(?:(?:lengthened|long[- ]length|integrated)\s+)?partials?(?:\s+reps?)?|half[- ]?rom|half\s+reps?)(?:\s*\([^)]{0,120}\))?(?:\s*—\s*|\s*,\s*|$)/gi, '')
    .trim();
  return cleaned || null;
}

// Clauses of a coach's note; a comma inside brackets belongs to its bracket.
const CLAUSE = /(?:\([^)]*\)|[^—,;\n.(]|\.(?!\s|$)|\()+/g;

/// The note once its set is given another type. A technique the page wrote in its own words ("Last
/// set to failure") would go on naming the old type, so the clause that states it goes.
function withoutTechnique(notes: string | null): string | null {
  const cleaned = cleanTechniqueNotes(notes);
  const states = (text: string) => getSetType({ notes: text, warmup: false } as DraftSet) !== 'normal';
  if (!cleaned || !states(cleaned)) return cleaned;
  return (cleaned.match(CLAUSE) ?? []).map(clause => clause.trim()).filter(clause => clause && !states(clause)).join(', ') || null;
}

export function addTechniqueNote(notes: string | null, technique: string): string {
  const base = withoutTechnique(notes);
  return base ? `${base} — ${technique}` : technique;
}

/// What a type itself changes about a set. The effort a set takes on leaving a warm-up or a set to
/// failure depends on the sets around it, which `withSetType` (setEditing.ts) knows.
export function applySetType(set: DraftSet, newType: SetType): Partial<DraftSet> {
  // Leaving AMRAP asks for a rep target, so a printed "AMRAP" stops standing in for one.
  const target = newType !== 'amrap' && hasOpenReps(set) ? { repsText: null } : {};
  return { ...target, ...typePatch(set, newType) };
}

function typePatch(set: DraftSet, newType: SetType): Partial<DraftSet> {
  switch (newType) {
    case 'warmup':
      return {
        warmup: true,
        targetRpe: null,
        rir: null,
        rpeSource: 'userEdited',
        notes: withoutTechnique(set.notes)
      };
    case 'dropset':
      return {
        warmup: false,
        notes: addTechniqueNote(set.notes, 'Dropset'),
        rpeSource: 'userEdited'
      };
    case 'amrap':
      return {
        warmup: false,
        targetRpe: 10,
        rir: '0',
        notes: addTechniqueNote(set.notes, 'To failure / AMRAP'),
        rpeSource: 'userEdited'
      };
    case 'myoreps':
      return {
        warmup: false,
        notes: addTechniqueNote(set.notes, 'Myo-reps'),
        rpeSource: 'userEdited'
      };
    case 'tempo':
      return { warmup: false, notes: addTechniqueNote(set.notes, 'Tempo set'), rpeSource: 'userEdited' };
    case 'pause':
      return { warmup: false, notes: addTechniqueNote(set.notes, 'Pause set'), rpeSource: 'userEdited' };
    case 'partials':
    case 'lengthenedPartials':
    case 'integratedPartials':
      return {
        warmup: false,
        notes: addTechniqueNote(set.notes, PARTIAL_TECHNIQUE_LABELS[newType]!),
        rpeSource: 'userEdited'
      };
    case 'normal':
    default:
      return {
        warmup: false,
        notes: withoutTechnique(set.notes),
        rpeSource: 'userEdited'
      };
  }
}
