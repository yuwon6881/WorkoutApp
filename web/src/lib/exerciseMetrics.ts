import type { ExerciseInsight, Unit } from '../types';
import { showSetDuration } from './setDuration';
import { showVolume, toDisplay } from './training';
import { showExerciseWeight, weightUnit, type WithWeightBasis } from './weightBasis';

export type ChartMetric = 'estimated1rm' | 'load' | 'volume' | 'reps' | 'hold';
type MetricPoint = ExerciseInsight['points'][number];

const repMetrics: ChartMetric[] = ['estimated1rm', 'load', 'volume', 'reps'];

/// What the chart can show. A timed exercise leads with its holds, and has nothing else to offer until
/// sets of reps were logged for it too.
export function chartMetricsFor({ trackingMode, longestHoldSeconds }: Pick<ExerciseInsight, 'trackingMode' | 'longestHoldSeconds'>, hasRepRecords: boolean): ChartMetric[] {
  if (longestHoldSeconds == null) return repMetrics;
  if (!hasRepRecords) return ['hold'];
  return trackingMode === 'duration' ? ['hold', ...repMetrics] : [...repMetrics, 'hold'];
}

export function metricValue(point: MetricPoint, metric: ChartMetric): number | null {
  if (metric === 'estimated1rm') return point.estimated1RmKg;
  if (metric === 'load') return point.loadKg;
  if (metric === 'volume') return point.volumeKg;
  if (metric === 'hold') return point.holdSeconds ?? null;
  return point.reps;
}

/// The first metric any session has a value for, so the chart never opens on an empty one.
export function defaultChartMetric(points: MetricPoint[], metrics: ChartMetric[] = repMetrics): ChartMetric {
  return metrics.find(candidate => points.some(point => metricValue(point, candidate) != null)) ?? metrics[0];
}

export function chartMetricLabel(metric: ChartMetric): string {
  if (metric === 'estimated1rm') return 'Estimated 1RM';
  if (metric === 'load') return 'Heaviest load';
  if (metric === 'volume') return 'Session volume';
  if (metric === 'hold') return 'Longest hold';
  return 'Reps';
}

/// The colour a measure keeps on an exercise's page (tones.css), on its record and on the chart alike:
/// what was lifted or held in the accent, how much work in teal, reps in blue.
export type MeasureTone = 'accent' | 'teal' | 'blue' | 'green';

export function chartMetricTone(metric: ChartMetric): MeasureTone {
  if (metric === 'volume') return 'teal';
  return metric === 'reps' ? 'blue' : 'accent';
}

/// An estimate is a calculation, not a plate on the bar: one decimal is as exact as it honestly is.
export function showEstimate(kg: number | null | undefined, unit: Unit, exercise: WithWeightBasis): string {
  const value = toDisplay(kg ?? null, unit);
  return value === null ? '—' : `${Number(value.toFixed(1))} ${weightUnit(unit, exercise)}`;
}

/// How one metric's value reads in the chart, in the unit and weight basis the exercise is logged in.
/// A logged load keeps the exact value that was entered.
export function formatMetricValue(value: number | null, metric: ChartMetric, unit: Unit, exercise: WithWeightBasis): string {
  if (value == null) return 'Unavailable';
  if (metric === 'reps') return `${value} reps`;
  if (metric === 'volume') return showVolume(value, unit);
  if (metric === 'hold') return showSetDuration(value);
  if (metric === 'estimated1rm') return showEstimate(value, unit, exercise);
  return showExerciseWeight(value, unit, exercise);
}

export function missingEstimateDetail(point: MetricPoint, unit: Unit, exercise: WithWeightBasis, showReserve: boolean) {
  const { loadKg, reps, rir, volumeKg } = point;
  const reserve = showReserve && rir ? ` · ${rir} ${rir === '1' ? 'rep' : 'reps'} in reserve` : '';
  const set = reps != null ? `${loadKg == null ? '' : `${showExerciseWeight(loadKg, unit, exercise)} × `}${reps} ${reps === 1 ? 'rep' : 'reps'}${reserve}` : null;
  const maxReps = 12; // Mirrors the server's Progression.MaxEstimatedReps for this explanation only.
  const effectiveReps = reps == null ? null : rir == null ? reps : /^[0-4]$/.test(rir) ? reps + Number(rir) : null;
  const reason = (showReserve || rir == null) && loadKg != null && loadKg > 0 && effectiveReps != null && effectiveReps > maxReps
    ? `This set counts as ${effectiveReps} reps for the estimate, above the ${maxReps}-rep limit.`
    : `No set in this workout qualified. Estimates need a loaded working set within ${maxReps} reps, including any reps in reserve, and close enough to failure.`;
  return { set, reason, hasVolume: volumeKg != null };
}
