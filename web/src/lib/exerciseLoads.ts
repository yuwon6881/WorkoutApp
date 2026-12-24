import type { Exercise, Unit } from '../types';
import { displayFactor, toDisplay } from './training';
import { equipmentGroupInfo } from './equipmentGroups';

export type LoadSource = 'exercise' | 'equipment' | 'app';

export type InheritedLoad = {
  stepKg: number;
  availableLoadsKg: number[] | null;
  source: LoadSource;
  equipmentGroup: string | null;
};

/// loadStepKg and availableLoadsKg are what progression uses now; the own fields are the exercise's
/// own rule, and none of them set means it inherits.
export type ExerciseLoadSettings = {
  gymProfileId?: string;
  loadStepKg: number;
  availableLoadsKg: number[] | null;
  defaultStepKg: number;
  isCustomized: boolean;
  revision: number;
  ownStepKg?: number | null;
  ownAvailableLoadsKg?: number[] | null;
  source?: LoadSource;
  inherited?: InheritedLoad | null;
  /** The exercise's own step as it was typed; `ownStepKg` reads it in the unit asked for. */
  typedStep?: { stepKg: number; unit: Unit } | null;
};

/// One stored rule: a step or a weight list. All null restores the inherited rule.
export type LoadRule = { loadStepKg: number | null; availableLoadsKg: number[] | null };

export type EquipmentLoad = {
  group: string; appDefaultStepKg: number; ownStepKg: number | null; ownAvailableLoadsKg: number[] | null;
  stepKg: number; availableLoadsKg: number[] | null; source: LoadSource; revision: number; exerciseCount: number;
};
export type LoadSettingsOverview = { equipment: EquipmentLoad[]; gymProfileId?: string };

// Keep full precision when saving pound-based equipment. Repeated unit switches must
// not change which loads exist on the machine.
export const loadSettingToKg = (value: number, unit: Unit) => unit === 'lb' ? value / 2.2046226218 : value;

/// A step or weight as it was typed, up to the three decimals its field accepts. One converted from
/// the other unit (2.5 kg is 5.5116 lb) reads at two instead.
export function displayLoadSetting(value: number, unit: Unit): string {
  const shown = value * displayFactor(unit);
  const typed = Number(shown.toFixed(3));
  return String(Math.abs(shown - typed) < 1e-5 ? typed : Number(shown.toFixed(2)));
}

export function formatAvailableLoads(values: number[], unit: Unit): string {
  return values.map(value => displayLoadSetting(value, unit)).join(', ');
}

/// "2.5 kg steps" or "5, 10, 15 kg": the rule in the words a lifter reads on a gym card.
export function describeLoad(stepKg: number | null, loadsKg: number[] | null, unit: Unit): string {
  if (loadsKg?.length) return loadsKg.length > 4
    ? `${loadsKg.length} weights · ${displayLoadSetting(loadsKg[0], unit)}–${displayLoadSetting(loadsKg[loadsKg.length - 1], unit)} ${unit}`
    : `${formatAvailableLoads(loadsKg, unit)} ${unit}`;
  if (stepKg === null) return 'Not set';
  return stepKg === 0 ? 'Fixed load, progress by reps' : `${displayLoadSetting(stepKg, unit)} ${unit} steps`;
}

/// Where the rule in use comes from, so "Default" never hides which default.
export function describeSource(source: LoadSource | undefined, group: string | null | undefined): string {
  if (source === 'exercise') return 'Set for this exercise';
  if (source === 'equipment') return `${group ? equipmentGroupInfo(group).label : 'Equipment'} default`;
  return 'App default';
}

export function nextAvailableLoad(value: number | null, weights: readonly number[], direction: 1 | -1): number | null {
  if (!weights.length) return value;
  if (value === null) return direction === 1 ? Math.min(...weights) : null;
  if (direction === 1) {
    const above = weights.filter(weight => weight > value + 0.00051);
    return above.length ? Math.min(...above) : value;
  }
  const below = weights.filter(weight => weight < value - 0.00051);
  return below.length ? Math.max(...below) : value;
}

/// Match a visible gym load back to its canonical value before saving (tolerating 3-decimal kg or
/// 2-decimal lb rounding of converted weights, matching Wear's CanonicalLoad).
export function availableLoadAtDisplay(value: number | null, weights: readonly number[], unit: Unit): number | undefined {
  if (value === null || !weights.length) return undefined;
  let best: number | undefined;
  let bestDiff = 0.005;
  for (const weight of weights) {
    const diff = Math.abs(toDisplay(weight, unit)! - value);
    if (diff === 0) return weight;
    if (diff < bestDiff) {
      bestDiff = diff;
      best = weight;
    }
  }
  return best;
}

/// Only an exercise that moves an external or added load has weights to configure.
export const loadAdjustable = (exercise: Pick<Exercise, 'loadModel'>): boolean =>
  exercise.loadModel === undefined || exercise.loadModel === 'external' || exercise.loadModel === 'full_bodyweight';
