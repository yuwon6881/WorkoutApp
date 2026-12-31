import type { SetPrescription } from '../types';
import type { RepPlan } from './liveAdjustmentAim';
import { hasOpenReps } from './setTarget';

const DEFAULT_RESERVE = 2;

/// The reserve a program aims for, read the way the server does: the printed reserve (a range or a
/// floor counts by its harder end), else 10 − RPE, else the default the logger names.
export function targetReserve(plan: SetPrescription | undefined): number {
  const text = plan?.rir?.trim();
  if (text === '5+') return 5;
  const range = text?.match(/^(\d+(?:\.\d+)?)\s*(?:(?:-|–|—|to)\s*(\d+(?:\.\d+)?)|\+)?$/i);
  if (range) return Math.min(Number(range[1]), range[2] === undefined ? Infinity : Number(range[2]));
  return plan?.targetRpe != null ? Math.max(0, 10 - plan.targetRpe) : DEFAULT_RESERVE;
}

/// The rep range a straight working set aims for, null when it states no rep count to steer by
/// (an AMRAP set's stored one-rep bound is a placeholder, not a target).
export function repPlan(plan: SetPrescription | undefined): RepPlan | null {
  if (!plan || plan.warmup || plan.repMin == null || plan.repMin <= 0 || hasOpenReps(plan)) return null;
  const high = plan.repMax != null && plan.repMax >= plan.repMin ? plan.repMax : plan.repMin;
  return { low: plan.repMin, high, goal: targetReserve(plan) };
}
