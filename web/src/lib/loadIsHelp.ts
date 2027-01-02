import type { Exercise, LoggedSet } from '../types';

export const ASSISTED = /\bassist(?:ed|ance)?\b/i;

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
