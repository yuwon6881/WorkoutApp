import type { Unit } from '../types';
import type { LoadEntry } from './resistanceVariant';
import { availableLoadAtDisplay, nextAvailableLoad } from './exerciseLoads';
import { displayFactor, toDisplay, toKg } from './training';

export type LoadDirection = 1 | -1;

/// What decides where a press lands, all in the shown unit.
export type LoadStops = {
  /** The fixed step, or 0 when only the reps change. */
  step: number;
  /** The exercise's own weights. When it has any, they are the only stops. */
  list?: readonly number[];
  max?: number;
};

const HEAVIEST_KG = 1000;
// A weight converted between units is shown to two decimals, so it can sit just off its own step.
const ROUNDING = 0.02;
const clean = (value: number) => Number(value.toFixed(6));

/// The weight one press of − or + lands on. A press always lands on a weight the equipment has, as
/// the server's suggestions do (LoadOptions.cs): the next whole step, not the current number plus a
/// step, so 132.28 lb goes to 135 rather than 137.28. A weight not recorded stays so until the lifter
/// adds one, and stepping below zero clears it again. The same rule is written in the watch app as
/// `stepLoad` (WorkoutFormat.kt); both are held to wear/app/src/test/resources/load-steps.json.
export function stepLoad(from: number | null, direction: LoadDirection, { step, list = [], max = Infinity }: LoadStops): number | null {
  if (list.length) return nextAvailableLoad(from, list, direction);
  if (step <= 0) return from;
  if (from === null) return direction === 1 ? 0 : null;
  const tolerance = Math.min(ROUNDING, step / 4);
  if (direction === 1) {
    const above = clean((Math.floor((from + tolerance) / step) + 1) * step);
    return above > max ? from : above;
  }
  return from <= 0 ? null : clean(Math.max(0, Math.ceil((from - tolerance) / step) - 1) * step);
}

export type LoadStepper = {
  /** The weight one press away from the one shown, in the shown unit. */
  next: (from: number | null, direction: LoadDirection) => number | null;
  /** A shown weight as the kilograms to save, keeping a listed weight exact. */
  toKg: (shown: number | null) => number | null;
};

/// One exercise's weights, ready to step through. Everything that moves a load in the logger (the
/// ± keys, the arrow keys and the keypad sheet) goes through this.
export function loadStepper({ stepKg, availableLoadsKg, unit, entry }: {
  stepKg: number;
  availableLoadsKg?: readonly number[] | null;
  unit: Unit;
  entry: LoadEntry;
}): LoadStepper {
  const listed = availableLoadsKg ?? [];
  // Bodyweight alone (nothing added, no assistance) is always there, whatever the list says.
  const reachable = listed.length && (entry === 'added' || entry === 'assistance') ? [0, ...listed] : listed;
  const stops: LoadStops = {
    step: clean(stepKg * displayFactor(unit)),
    list: reachable.map(kg => toDisplay(kg, unit)!),
    max: HEAVIEST_KG * displayFactor(unit)
  };
  return {
    next: (from, direction) => stepLoad(from, direction, stops),
    toKg: shown => availableLoadAtDisplay(shown, listed, unit) ?? toKg(shown, unit)
  };
}
