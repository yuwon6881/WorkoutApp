import type { Exercise, LoggedSet } from '../types';
import { weightUnit, type WithWeightBasis } from './weightBasis';

type ResistanceMode = NonNullable<LoggedSet['resistanceMode']>;
type Named = { name: string; loadModel?: Exercise['loadModel'] };

const ASSISTED = /\bassist(?:ed|ance)?\b/i;
const WEIGHTED = /\bweighted\b/i;

/// A bodyweight movement's name already says how it is loaded: "Weighted Pull-Up" adds load,
/// "Assisted Dip" takes some away, and a plain "Pull-Up" is bodyweight alone. The lifter never
/// picks the mode per set. Mirrors ResistanceModes.ForExercise on the server.
export function resistanceModeFor(loadModel: Exercise['loadModel'] | undefined, name: string, warmup = false): ResistanceMode {
  if (warmup && loadModel !== 'full_bodyweight') return 'bodyweight';
  if (loadModel === 'full_bodyweight') return ASSISTED.test(name) ? 'assistance' : WEIGHTED.test(name) ? 'added' : 'bodyweight';
  return loadModel === 'bodyweight_context_only' || loadModel === 'reps_only' ? 'reps_only' : 'external';
}

/// Whether the number entered is help taken off the lift, so a bigger number is an easier set.
/// Mirrors ResistanceVariant.LoadIsHelp on the server: full-bodyweight assistance rows, or a custom
/// exercise logged as a plain (external) load whose name names assistance.
export function loadIsHelp(
  loadModel: Exercise['loadModel'] | undefined,
  resistanceMode: LoggedSet['resistanceMode'] | undefined,
  name: string
): boolean {
  return resistanceMode === 'assistance' || ((loadModel ?? 'external') === 'external' && ASSISTED.test(name));
}

export function isExternalAssisted(exercise: Named): boolean {
  const model = exercise.loadModel ?? 'external';
  return model === 'external' && loadIsHelp(model, undefined, exercise.name);
}

/// How the load field reads. An assisted machine logged as an external load still gets the
/// assistance treatment, since a bigger number there also means an easier set.
export type LoadEntry = 'external' | 'added' | 'assistance' | 'bodyweight' | 'none';

export function loadEntryFor(exercise: Named): LoadEntry {
  const mode = resistanceModeFor(exercise.loadModel ?? 'external', exercise.name);
  if (mode === 'reps_only') return 'none';
  if (mode === 'external') return loadIsHelp(exercise.loadModel, mode, exercise.name) ? 'assistance' : 'external';
  return mode;
}

/// The sign in front of a load: added weight is "+", assistance subtracts from bodyweight.
export const loadSign = (entry: LoadEntry): string => entry === 'added' ? '+' : entry === 'assistance' ? '−' : '';

/// What − and + do to a load. More assistance is an easier set, so it is never called heavier.
export function loadStepName(entry: LoadEntry, direction: 1 | -1): string {
  if (entry === 'assistance') return direction === 1 ? 'More assistance' : 'Less assistance';
  return direction === 1 ? 'Heavier' : 'Lighter';
}

export function fixedLoadNote(entry: LoadEntry): string | null {
  if (entry === 'bodyweight') return 'Bodyweight only. No weight to enter.';
  if (entry === 'none') return 'This exercise has no weight entry.';
  return null;
}

/// The load column's heading, so the number below it is never read as the wrong kind of weight.
export function loadColumnLabel(entry: LoadEntry, unit: string, exercise: WithWeightBasis = {}): string {
  if (entry === 'assistance') return 'Assist';
  if (entry === 'bodyweight' || entry === 'none') return 'Load';
  return `${loadSign(entry)}${weightUnit(unit, exercise)}`;
}

/// What the load field is called for a screen reader, in the same words as the column.
export function loadFieldName(entry: LoadEntry, exercise: WithWeightBasis = {}): string {
  if (entry === 'added') return 'added weight';
  if (entry === 'assistance') return 'assistance weight, more is easier';
  if (entry === 'bodyweight') return 'bodyweight, no load to enter';
  return exercise.weightBasis === 'per_side' ? 'weight per side' : 'weight';
}
