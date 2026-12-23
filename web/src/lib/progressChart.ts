/// Pure geometry for the exercise progress line chart, kept out of the component so the scale
/// and hit-testing rules can be tested without rendering.

export type ChartScale = { min: number; max: number; ticks: number[] };

export type ChartPoint = {
  key: string;
  /// The calendar day of the workout, "2026-10-27", which places it on the time axis.
  day: string;
  date: string;
  value: number | null;
  missingDetail?: { set: string | null; reason: string; hasVolume: boolean };
};

/**
 * Downsample chart points to at most `maxPoints` using Largest-Triangle-Three-Buckets (LTTB)
 * while strictly preserving the first point, the last point, and any currently selected point.
 */
export function downsampleChartPoints(
  points: ChartPoint[],
  maxPoints = 80,
  selectedKey?: string | null
): ChartPoint[] {
  if (points.length <= maxPoints || maxPoints < 3) return points;

  const sampled: ChartPoint[] = [points[0]];
  const bucketSize = (points.length - 2) / (maxPoints - 2);

  let aIndex = 0;

  for (let i = 0; i < maxPoints - 2; i++) {
    const bucketStart = Math.floor(i * bucketSize) + 1;
    const bucketEnd = Math.min(Math.floor((i + 1) * bucketSize) + 1, points.length - 1);

    const nextBucketStart = Math.floor((i + 1) * bucketSize) + 1;
    const nextBucketEnd = Math.min(Math.floor((i + 2) * bucketSize) + 1, points.length - 1);

    let avgX = 0;
    let avgY = 0;
    let count = 0;
    for (let j = nextBucketStart; j < nextBucketEnd; j++) {
      avgX += j;
      avgY += points[j].value ?? 0;
      count++;
    }
    if (count > 0) {
      avgX /= count;
      avgY /= count;
    } else {
      avgX = nextBucketStart;
      avgY = points[Math.min(nextBucketStart, points.length - 1)]?.value ?? 0;
    }

    const ax = aIndex;
    const ay = points[aIndex].value ?? 0;

    let maxArea = -1;
    let maxAreaIndex = bucketStart;
    let selectedInBucket = -1;

    for (let j = bucketStart; j < bucketEnd; j++) {
      if (selectedKey && points[j].key === selectedKey) {
        selectedInBucket = j;
        break;
      }
      const yVal = points[j].value ?? 0;
      const area = Math.abs((ax - avgX) * (yVal - ay) - (ax - j) * (avgY - ay));
      if (area > maxArea) {
        maxArea = area;
        maxAreaIndex = j;
      }
    }

    const chosenIndex = selectedInBucket >= 0 ? selectedInBucket : maxAreaIndex;
    sampled.push(points[chosenIndex]);
    aIndex = chosenIndex;
  }

  sampled.push(points[points.length - 1]);
  return sampled;
}

function niceStep(rough: number) {
  const exponent = Math.floor(Math.log10(rough));
  const base = 10 ** exponent;
  const fraction = rough / base;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * base;
}

/// A y scale with round gridline values that frames every known value. A single value (or a
/// flat series) sits on the middle gridline rather than on an edge. Values that are never
/// negative never produce a negative tick.
export function chartScale(values: number[], targetTicks = 3): ChartScale {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const flat = high === low;
  const span = flat ? Math.max(1, Math.abs(high) * 0.2) : high - low;
  const step = niceStep(span / Math.max(1, targetTicks - 1));
  let min = flat ? Math.round(low / step) * step - step : Math.floor(low / step) * step;
  let max = flat ? min + step * 2 : Math.ceil(high / step) * step;
  if (low >= 0 && min < 0) {
    max -= min;
    min = 0;
  }
  if (max === min) max = min + step;
  const ticks: number[] = [];
  for (let tick = min; tick <= max + step / 2; tick += step) ticks.push(Number(tick.toPrecision(12)));
  return { min, max, ticks };
}

const DAY_MS = 86_400_000;
const dayNumber = (day: string) => Math.round(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) / DAY_MS);
const dayLabel = (day: number, options: Intl.DateTimeFormatOptions) =>
  new Date(day * DAY_MS).toLocaleDateString('en', { ...options, timeZone: 'UTC' });

/// X positions by date, so a break in training reads as a gap instead of closing up. One day of
/// workouts is centered; several days span the width.
export function datePositions(days: readonly string[], left: number, right: number): number[] {
  const numbers = days.map(dayNumber);
  const first = numbers[0], span = (numbers.at(-1) ?? 0) - first;
  return numbers.map(day => span > 0 ? left + ((day - first) / span) * (right - left) : (left + right) / 2);
}

export type DateTick = { x: number; label: string };

/// Dates under the plot: even steps of days for a short span, the first of a month or year for a long
/// one. January carries its year, and no more than `most` labels are given.
export function dateTicks(days: readonly string[], left: number, right: number, most: number): DateTick[] {
  if (!days.length) return [];
  const first = dayNumber(days[0]), last = dayNumber(days.at(-1)!), span = last - first;
  if (span < 1) return [{ x: (left + right) / 2, label: dayLabel(last, { month: 'short', day: 'numeric', year: 'numeric' }) }];
  const x = (day: number) => left + ((day - first) / span) * (right - left);
  if (span < 62) {
    const step = Math.max(1, Math.ceil(span / Math.max(1, most - 1)));
    const ticks: DateTick[] = [];
    for (let day = last; day >= first; day -= step) ticks.unshift({ x: x(day), label: dayLabel(day, { month: 'short', day: 'numeric' }) });
    return ticks;
  }
  const start = new Date(first * DAY_MS);
  const months: { month: number; day: number }[] = [];
  for (let month = start.getUTCFullYear() * 12 + start.getUTCMonth(); ; month++) {
    const day = Date.UTC(Math.floor(month / 12), month % 12, 1) / DAY_MS;
    if (day > last) break;
    if (day >= first) months.push({ month, day });
  }
  const step = [1, 2, 3, 6, 12, 24, 60, 120].find(size => months.filter(item => item.month % size === 0).length <= most) ?? 240;
  return months.filter(item => item.month % step === 0)
    .map(item => ({ x: x(item.day), label: item.month % 12 === 0 ? String(item.month / 12) : dayLabel(item.day, { month: 'short' }) }));
}

/// The point whose x position is closest to the pointer, so every workout can be picked wherever it
/// sits, including the first and last inside the plot padding.
export function nearestPointIndex(positions: number[], x: number) {
  let best = 0;
  for (let index = 1; index < positions.length; index++) {
    if (Math.abs(positions[index] - x) < Math.abs(positions[best] - x)) best = index;
  }
  return best;
}

/// A short gridline label: whole numbers stay whole, and large values are abbreviated.
export function tickLabel(value: number) {
  if (Math.abs(value) >= 10000) return `${Number((value / 1000).toFixed(1))}k`;
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(1)));
}
