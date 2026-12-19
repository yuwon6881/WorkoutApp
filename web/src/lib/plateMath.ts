import type { Unit } from '../types';

/// The plates a gym commonly has, heaviest first, in the unit they are stamped in.
export const PLATE_SETS: Record<Unit, readonly number[]> = {
  kg: [25, 20, 15, 10, 5, 2.5, 1.25, 0.5],
  lb: [45, 35, 25, 10, 5, 2.5]
};

/// The bars offered, in the unit they are stamped in: a men's and women's bar, a short or technique
/// bar, an EZ bar and a trap bar.
export const BAR_WEIGHTS: Record<Unit, readonly number[]> = {
  kg: [20, 15, 10, 25],
  lb: [45, 35, 25, 55]
};

/// Plates switched on until the lifter changes them: everything but the tiny 0.5 kg change plates.
export const DEFAULT_PLATES: Record<Unit, readonly number[]> = {
  kg: [25, 20, 15, 10, 5, 2.5, 1.25],
  lb: [45, 35, 25, 10, 5, 2.5]
};

/// The bar an exercise's equipment starts from, in the given unit.
export function defaultBar(equipment: string | undefined, unit: Unit): number {
  const kind = equipment?.trim().toLowerCase() ?? '';
  if (kind === 'ez-bar') return unit === 'lb' ? 25 : 10;
  if (kind === 'trap bar') return unit === 'lb' ? 55 : 25;
  return unit === 'lb' ? 45 : 20;
}

export type PlateCount = { plate: number; count: number };

export type PlateLoad = {
  /// Plates for one side of the bar, heaviest first.
  perSide: PlateCount[];
  /// The total the bar and those plates make.
  total: number;
  /// How far that total is from the target: negative when it falls short. Zero when exact.
  difference: number;
  /// The next total above \`total\` the plates can make, when the target cannot be loaded exactly.
  nextUp: number | null;
};

// Hundredths, so 1.25 and 2.5 add up exactly.
const units = (value: number) => Math.round(value * 100);

/**
 * The plates for each side that get closest to the target without going over, taking the heaviest
 * plates first (the way a lifter loads a bar). With a full set of every size this greedy choice is
 * also the fewest plates. A target under the bar loads the bar alone.
 */
export function loadBar(target: number, bar: number, plates: readonly number[]): PlateLoad {
  const sorted = [...new Set(plates)].filter(plate => plate > 0).sort((a, b) => b - a);
  let side = Math.max(0, Math.floor((units(target) - units(bar)) / 2));
  const perSide: PlateCount[] = [];
  for (const plate of sorted) {
    const count = Math.floor(side / units(plate));
    if (count > 0) {
      perSide.push({ plate, count });
      side -= count * units(plate);
    }
  }
  const loadedSide = perSide.reduce((sum, item) => sum + item.count * units(item.plate), 0);
  const total = (units(bar) + 2 * loadedSide) / 100;
  const rawDiff = total - target;
  const difference = Math.abs(rawDiff) < 1e-9 ? 0 : Math.round(rawDiff * 1000) / 1000;
  const smallest = sorted.at(-1);
  const nextUp = difference < 0 && smallest !== undefined ? (units(total) + 2 * units(smallest)) / 100 : null;
  return { perSide, total, difference, nextUp };
}

/// The step the weight stepper moves by: one pair of the smallest plate switched on.
export function plateStep(plates: readonly number[], unit: Unit): number {
  const smallest = Math.min(...plates.filter(plate => plate > 0));
  return Number.isFinite(smallest) ? smallest * 2 : unit === 'lb' ? 5 : 2.5;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) { [x, y] = [y, x % y]; }
  return x;
}

/// The finest increment a pair of plates can form (smaller than `plateStep` when plates do not
/// divide evenly, e.g. 25 and 10 -> 10 kg total instead of 20 kg).
export function plateGridStep(plates: readonly number[], unit: Unit): number {
  const sizes = plates.filter(plate => plate > 0).map(units);
  if (!sizes.length) return plateStep(plates, unit);
  return (sizes.reduce(gcd) * 2) / 100;
}

/// A plate's height on the drawn bar, relative to the heaviest plate a gym uses.
export function plateHeight(plate: number, unit: Unit): number {
  const largest = PLATE_SETS[unit][0];
  return Math.max(0.42, Math.min(1, 0.36 + 0.64 * Math.sqrt(plate / largest)));
}

const BAR_EQUIPMENT = ['barbell', 'ez-bar', 'trap bar'];

/**
 * Whether a movement is loaded with plates on a bar. The catalog's equipment decides when it is
 * known; before the library has loaded, the name stands in (a barbell lift says so, or is one of the
 * barbell staples).
 */
export function loadsPlates(equipment: string | undefined, name: string): boolean {
  if (equipment) return BAR_EQUIPMENT.includes(equipment.trim().toLowerCase());
  return /barbell|\bez[- ]?bar|trap bar|deadlift|\b(back|front|box|pause|paused) squat\b/i.test(name)
    && !/dumbbell|kettlebell|machine|smith|cable/i.test(name);
}
