import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from './api';
import type { FinishPlanOption, FinishPlanPreview } from './finishPlanContract';
import { closedReviews, forgetClosedReview, nextPlanQuestion, rememberClosedReview, updatedWorkouts, type PlanReview } from './planReview';

const option = (key: string, ...weeks: number[]): FinishPlanOption => ({
  key, label: key, targets: weeks.map(week => ({ id: `${key}-${week}`, label: `Week ${week} · Upper`, repeat: false, skipped: false, week, workout: 'Upper' }))
});
const preview = (options: FinishPlanOption[]): FinishPlanPreview =>
  ({ options, edits: [], counts: { block: 0, program: 0 }, changes: [], changesHash: 'h', programRevision: 1, dayRevisions: {} });
const review = (id: string, options = [option('bench/swap', 2, 3)]): PlanReview =>
  ({ workout: { id, name: 'Upper', startedAt: '2026-12-28T04:30:00Z' }, preview: preview(options) });

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); }
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('questions closed on this device', () => {
  it('are kept per account until the server has them', () => {
    rememberClosedReview('me', 'a');
    rememberClosedReview('me', 'b');
    rememberClosedReview('me', 'a');
    expect(closedReviews('me')).toEqual(['b', 'a']);
    expect(closedReviews('someone else')).toEqual([]);
    forgetClosedReview('me', 'b');
    forgetClosedReview('me', 'a');
    expect(closedReviews('me')).toEqual([]);
  });

  it('never stop the app when storage is unavailable or unreadable', () => {
    localStorage.setItem('workout-plan-review-closed', 'not json');
    expect(closedReviews('me')).toEqual([]);
    vi.stubGlobal('localStorage', undefined);
    expect(() => rememberClosedReview('me', 'a')).not.toThrow();
    expect(closedReviews('me')).toEqual([]);
  });
});

describe('the next question', () => {
  it('is not looked for when everything waiting was answered here', async () => {
    const next = vi.spyOn(api, 'nextPlanReview');
    expect(await nextPlanQuestion('me', ['a'], new Set(['a']))).toBeNull();
    expect(await nextPlanQuestion('me', [], new Set())).toBeNull();
    expect(next).not.toHaveBeenCalled();
  });

  it('first hands over what was closed without a connection, and only what still waits', async () => {
    rememberClosedReview('me', 'gone');
    rememberClosedReview('me', 'a');
    const answer = vi.spyOn(api, 'answerPlanReview').mockResolvedValue({ programUpdates: [] });
    vi.spyOn(api, 'nextPlanReview').mockResolvedValue(review('b'));
    const settled = new Set<string>();

    expect((await nextPlanQuestion('me', ['a', 'b'], settled))?.workout.id).toBe('b');
    expect(answer.mock.calls.map(([id, input]) => [id, input.planUpdate])).toEqual([['a', undefined]]);
    expect(closedReviews('me')).toEqual([]);
    expect(settled.has('a')).toBe(true);
  });

  it('keeps a closed question for later when it cannot be handed over, and asks nothing meanwhile', async () => {
    rememberClosedReview('me', 'a');
    vi.spyOn(api, 'answerPlanReview').mockRejectedValue(new ApiError('offline', 0));
    const next = vi.spyOn(api, 'nextPlanReview');
    await expect(nextPlanQuestion('me', ['a', 'b'], new Set())).rejects.toThrow();
    expect(closedReviews('me')).toEqual(['a']);
    expect(next).not.toHaveBeenCalled();
  });

  it('is left out when no later workout could take the changes', async () => {
    const skipped = option('bench/reps', 2);
    skipped.targets[0].skipped = true;
    vi.spyOn(api, 'nextPlanReview').mockResolvedValue(review('a', [skipped]));
    expect(await nextPlanQuestion('me', ['a'], new Set())).toBeNull();
  });
});

it('counts each changed workout once, however many of its exercises change', () => {
  const options = [option('bench/swap', 2, 3), option('row/swap', 3, 4)];
  expect(updatedWorkouts(options, { 'bench/swap': ['bench/swap-2', 'bench/swap-3'], 'row/swap': ['row/swap-3'] })).toBe(2);
  expect(updatedWorkouts(options, { 'bench/swap': [] })).toBe(0);
});
