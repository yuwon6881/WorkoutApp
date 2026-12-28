import { api } from './api';
import type { FinishPlanOption, FinishPlanPreview } from './finishPlanContract';
import { applicableOptions, targetWorkoutsSummary } from './finishPlanSelection';

/// A workout finished on the watch whose plan changes still wait for an answer, with the finish screen's own offer.
export type PlanReview = { workout: { id: string; name: string; startedAt: string }; preview: FinishPlanPreview };

// Closing the question leaves the program alone, for good. The answer is kept here until the server has it, so a
// question closed without a connection does not come back the next time the app is opened.
const storageKey = 'workout-plan-review-closed';

export function closedReviews(accountId: string): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as { accountId?: string; ids?: unknown } | null;
    return stored?.accountId === accountId && Array.isArray(stored.ids) ? stored.ids.filter(id => typeof id === 'string') : [];
  } catch { return []; }
}

export function rememberClosedReview(accountId: string, id: string): void {
  write(accountId, [...closedReviews(accountId).filter(other => other !== id), id]);
}

export function forgetClosedReview(accountId: string, id: string): void {
  write(accountId, closedReviews(accountId).filter(other => other !== id));
}

function write(accountId: string, ids: string[]): void {
  try {
    if (ids.length === 0) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, JSON.stringify({ accountId, ids }));
  } catch { /* Without storage the question may be asked once more. */ }
}

/// Hands over the questions closed here, then reads the next one, if any. `settled` holds what this page has answered,
/// which `waiting`, from an earlier launch read, may still name.
export async function nextPlanQuestion(accountId: string, waiting: string[], settled: Set<string>): Promise<PlanReview | null> {
  for (const id of closedReviews(accountId)) {
    if (waiting.includes(id)) await api.answerPlanReview(id, { mutationId: crypto.randomUUID() });
    settled.add(id);
    forgetClosedReview(accountId, id);
  }
  if (waiting.every(id => settled.has(id))) return null;
  const next = await api.nextPlanReview();
  return next && !settled.has(next.workout.id) && applicableOptions(next.preview.options).length > 0 ? next : null;
}

/// The later workouts a saved answer changed, for the message that confirms it.
export function updatedWorkouts(options: FinishPlanOption[], selected: Record<string, string[]>): number {
  return targetWorkoutsSummary(options.flatMap(option => option.targets.filter(target => selected[option.key]?.includes(target.id)))).count;
}
