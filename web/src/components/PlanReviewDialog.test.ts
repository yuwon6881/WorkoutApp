import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PlanReview } from '../lib/planReview';
import { PlanReviewDialog } from './PlanReviewDialog';

const review: PlanReview = {
  workout: { id: 'a', name: 'Upper', startedAt: '2026-12-28T04:30:00Z' },
  preview: {
    edits: [], counts: { block: 0, program: 2 }, changes: ['library exercise'], changesHash: 'h', programRevision: 1, dayRevisions: {},
    options: [{ key: 'bench/swap', label: 'Bench Press · Swap to Chest Press', targets: [2, 3].map(week => (
      { id: `row-${week}`, label: `Week ${week} · Upper`, repeat: true, skipped: false, week, workout: 'Upper' })) }]
  }
};
const html = renderToStaticMarkup(createElement(PlanReviewDialog, { review, onClose: () => undefined, onUpdate: async () => null }));

describe('PlanReviewDialog', () => {
  it('names the workout and its day, and asks the finish screen\'s question once', () => {
    expect(html).toContain('You finished Upper on your watch on Mon, Dec 28.');
    expect(html.match(/Update future workouts\?<\//g)).toHaveLength(1);
    expect(html).toContain('Bench Press · Swap to Chest Press');
    expect(html).toContain('Matching future workouts · 2');
    expect(html).toContain('Upper in weeks 2 and 3');
  });

  it('starts on this workout only, which its one button then keeps', () => {
    expect(html).toMatch(/<input type="radio"[^>]*checked=""[^>]*\/><span>This workout only/);
    expect(html).toContain('>Keep this workout only</button>');
  });
});
