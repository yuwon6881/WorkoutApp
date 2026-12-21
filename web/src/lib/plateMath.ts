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

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) { [x, y] = [y, x % y]; }
  return x;
}

/// The plates switched on, in hundredths, heaviest first, and the finest amount a side can change by.
function plateSizes(plates: readonly number[]): { sizes: number[]; step: number } {
  const sizes = [...new Set(plates.map(units))].filter(size => size > 0).sort((a, b) => b - a);
  return { sizes, step: sizes.length ? sizes.reduce(gcd) : 0 };
}

/**
 * For every side load up to `limit` steps, the fewest plates that make it exactly (-1 when no plates
 * can) and the plate added last. Iterating heaviest first with a strict comparison keeps the heaviest
 * plate on a tie, the way a lifter loads a bar; with a standard plate set this matches loading
 * heaviest first, and with uneven plates (25 and 10) it still finds 30 as 10 + 10 + 10.
 */
function sideTable(sizes: number[], step: number, limit: number) {
  const fewest = new Int32Array(limit + 1).fill(-1);
  const last = new Int32Array(limit + 1);
  fewest[0] = 0;
  for (let i = 1; i <= limit; i++) {
    for (const size of sizes) {
      const before = i - size / step;
      if (before < 0 || fewest[before] < 0) continue;
      if (fewest[i] < 0 || fewest[before] + 1 < fewest[i]) {
        fewest[i] = fewest[before] + 1;
        last[i] = size;
      }
    }
  }
  return { fewest, last };
}

// Past any real bar (and the calculator's 1,000 kg limit), so a mistyped target cannot build a huge table.
const MAX_SIDE = units(2000);

/// The side loads (in hundredths) the plates can make next to `side`: the most at or under it and the
/// least over it.
function sideNeighbours(sizes: number[], step: number, side: number) {
  if (!sizes.length) return { below: 0, above: null as number | null, table: null };
  const target = Math.max(0, Math.floor(Math.min(side, MAX_SIDE) / step));
  const table = sideTable(sizes, step, target + sizes[0] / step);
  let below = target;
  while (below > 0 && table.fewest[below] < 0) below--;
  let above = target + 1;
  while (table.fewest[above] < 0) above++;
  return { below: below * step, above: above * step, table };
}

/**
 * The plates for each side that get closest to the target without going over, with the fewest plates
 * and the heaviest first. A target under the bar loads the bar alone.
 */
export function loadBar(target: number, bar: number, plates: readonly number[]): PlateLoad {
  const { sizes, step } = plateSizes(plates);
  const side = Math.max(0, Math.floor((units(target) - units(bar)) / 2));
  const { below, above, table } = sideNeighbours(sizes, step, side);
  const counts = new Map<number, number>();
  if (table) {
    for (let i = below / step; i > 0; i -= table.last[i] / step) {
      counts.set(table.last[i], (counts.get(table.last[i]) ?? 0) + 1);
    }
  }
  const perSide = [...counts].sort((a, b) => b[0] - a[0]).map(([size, count]) => ({ plate: size / 100, count }));
  const total = (units(bar) + 2 * below) / 100;
  const rawDiff = total - target;
  const difference = Math.abs(rawDiff) < 1e-9 ? 0 : Math.round(rawDiff * 1000) / 1000;
  const nextUp = difference < 0 && above !== null ? (units(bar) + 2 * above) / 100 : null;
  return { perSide, total, difference, nextUp };
}

/**
 * The loadable total one step from `from` in the given direction: the next weight the bar and plates
 * can make exactly, never under the bar. A weight between loadable totals steps to the one on that
 * side, so the steppers only ever land on weights the plates make.
 */
export function steppedLoad(from: number, bar: number, plates: readonly number[], direction: 1 | -1): number {
  const { sizes, step } = plateSizes(plates);
  if (!sizes.length) return bar;
  const side = (units(from) - units(bar)) / 2;
  if (direction > 0) {
    const { above } = sideNeighbours(sizes, step, Math.max(0, side));
    return side < 0 ? bar : (units(bar) + 2 * (above ?? 0)) / 100;
  }
  if (side <= 0) return bar;
  // Just under the current side load, so an exact load steps to the one below it.
  const { below } = sideNeighbours(sizes, step, Math.ceil(side) - 1);
  return (units(bar) + 2 * below) / 100;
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
