import type { Unit } from '../types';
import { displayLoadSetting, loadSettingToKg, type LoadRule } from './exerciseLoads';
import { parseTypedNumber } from './numberInput';
import { stepLoad } from './loadStepper';
import { validateExerciseLoads } from './validation';

export type LoadMode = 'increment' | 'weights' | 'reps';

/// A weight rule while it is being edited. Switching mode keeps the other modes' values, so looking
/// at them and coming back loses nothing.
export type LoadRuleDraft = {
  mode: LoadMode;
  /** The step as typed, in the shown unit. */
  step: string;
  /** The rule's own step as it reads and as it is stored, so an untouched value is never re-rounded. */
  savedStep: { text: string; kg: number } | null;
  weightsKg: number[];
};

/// What an exercise with no rule of its own follows.
export type InheritedRule = { stepKg?: number | null; loadsKg?: number[] | null };

export const INHERIT: LoadRule = { loadStepKg: null, availableLoadsKg: null };

const STEP_PRESETS: Record<Unit, readonly number[]> = {
  kg: [0.5, 1, 1.25, 2, 2.5, 5, 10, 20, 50],
  lb: [1, 2.5, 5, 10, 15, 20, 25, 50, 100, 110]
};

export const isOwnRule = (rule: LoadRule): boolean => rule.loadStepKg !== null || rule.availableLoadsKg !== null;

export function draftOf(rule: LoadRule, inherited: InheritedRule, unit: Unit): LoadRuleDraft {
  const own = isOwnRule(rule);
  const loads = own ? rule.availableLoadsKg : inherited.loadsKg;
  const stepKg = own ? rule.loadStepKg : inherited.stepKg;
  const text = stepKg ? displayLoadSetting(stepKg, unit) : '';
  return {
    mode: loads ? 'weights' : stepKg === 0 ? 'reps' : 'increment',
    step: text || (unit === 'kg' ? '2.5' : '5'),
    savedStep: stepKg && text ? { text, kg: stepKg } : null,
    weightsKg: loads ?? []
  };
}

export const typedStep = (step: string): number | null => parseTypedNumber(step, { decimals: 3 })?.value ?? null;

/// The rule a draft describes, or what has to change before it is one.
export function readDraft(draft: LoadRuleDraft, unit: Unit): { rule: LoadRule } | { problem: string } {
  if (draft.mode === 'reps') return { rule: { loadStepKg: 0, availableLoadsKg: null } };
  if (draft.mode === 'weights') {
    const problem = validateExerciseLoads(draft.weightsKg.join(', '), draft.weightsKg, true);
    return problem ? { problem } : { rule: { loadStepKg: null, availableLoadsKg: draft.weightsKg } };
  }
  const kg = draft.savedStep?.text === draft.step ? draft.savedStep.kg : loadSettingToKg(typedStep(draft.step) ?? NaN, unit);
  const problem = draft.step.trim() && kg === 0
    ? 'Enter an increment greater than zero, or choose Reps only.'
    : validateExerciseLoads(draft.step, [kg], false);
  return problem ? { problem } : { rule: { loadStepKg: kg, availableLoadsKg: null } };
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

export function sameRule(a: LoadRule, b: LoadRule): boolean {
  if ((a.loadStepKg === null) !== (b.loadStepKg === null) || (a.availableLoadsKg === null) !== (b.availableLoadsKg === null)) return false;
  if (a.loadStepKg !== null && !near(a.loadStepKg, b.loadStepKg!)) return false;
  return a.availableLoadsKg === null || (a.availableLoadsKg.length === b.availableLoadsKg!.length
    && a.availableLoadsKg.every((value, index) => near(value, b.availableLoadsKg![index])));
}

/// The rule to keep for a choice: one that says exactly what the default already says follows the
/// default, so stepping up and back down again leaves nothing behind. A rule the exercise already had
/// of its own stays its own, even where today's default happens to say the same.
export function ruleToKeep(rule: LoadRule, inherited: InheritedRule, existing: LoadRule = INHERIT): LoadRule {
  if (isOwnRule(existing) && sameRule(rule, existing)) return existing;
  const fallback: LoadRule = inherited.loadsKg
    ? { loadStepKg: null, availableLoadsKg: inherited.loadsKg }
    : { loadStepKg: inherited.stepKg ?? null, availableLoadsKg: null };
  return isOwnRule(fallback) && sameRule(rule, fallback) ? INHERIT : rule;
}

/// The next common step up or down from what is typed, or null at either end.
export function nextStepPreset(step: string, direction: 1 | -1, unit: Unit): number | null {
  const from = typedStep(step);
  if (from === null || !Number.isFinite(from)) return null;
  const presets = STEP_PRESETS[unit];
  return (direction === 1
    ? presets.find(value => value > from + 1e-8)
    : [...presets].reverse().find(value => value < from - 1e-8)) ?? null;
}

/// The next few weights a step gives, from a load most lifters recognise, so the number is seen at
/// work: "20 → 22.5 → 25 → 27.5 kg".
export function stepLadder(step: string, unit: Unit): string | null {
  const value = typedStep(step);
  if (value === null || value <= 0) return null;
  const weights = [stepLoad((unit === 'kg' ? 20 : 45) - 0.05, 1, { step: value })];
  while (weights.length < 4) weights.push(stepLoad(weights[weights.length - 1], 1, { step: value }));
  return `${weights.map(weight => Number(weight!.toFixed(3))).join(' → ')} ${unit}`;
}
