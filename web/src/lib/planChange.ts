import type { Session } from '../types';
import type { WorkoutRecoveryRecord } from './workoutRecovery';

/// What the server made of a workout started from this device's saved copy after the plan moved on elsewhere:
/// its day is over, so it is saved on its own; it is finished, so it stays as it was done; or there is a choice.
export type PlanChange = 'separate' | 'kept' | 'ask';

export const planChangeNotice: Record<Exclude<PlanChange, 'ask'>, string> = {
  separate: 'This day was done or removed on another device, so this workout is saved on its own.',
  kept: 'Your plan was changed on another device. This workout stays as you did it, and the new plan applies from next time.'
};

export const isPlanChangeNotice = (message: string): boolean => Object.values(planChangeNotice).includes(message);

export const isFinished = (record: WorkoutRecoveryRecord | null): boolean => Boolean(record?.operations.some(operation => operation.type === 'finish'));

export function planChange(before: Session, saved: Session, record: WorkoutRecoveryRecord | null): PlanChange | null {
  if (before.templateId && !saved.templateId) return 'separate';
  if (!saved.planChanges) return null;
  return isFinished(record) ? 'kept' : 'ask';
}

/// "Bench press, Row and 3 more", so a long list stays one short line.
export function joinNames(names: string[]): string {
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown[0] ?? '';
}

/// Names the exercises whose plan is different now. None are named when they only changed places.
export const describePlanChanges = (names: string[]): string =>
  names.length ? `What changed: ${joinNames(names)}.` : 'The exercises are in a new order.';
