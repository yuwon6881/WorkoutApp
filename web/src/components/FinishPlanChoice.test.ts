import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FinishPlanOption, FinishPlanPreview } from '../lib/finishPlanContract';
import { FinishPlanChoice } from './FinishPlanChoice';
import type { FinishPlanUpdate } from './useFinishPlanUpdate';

const preview = (options: FinishPlanOption[]): FinishPlanPreview => ({
  options,
  edits: [],
  counts: { block: 0, program: 0 },
  changes: [],
  changesHash: 'hash',
  programRevision: 1,
  dayRevisions: {}
});

const render = (options: FinishPlanOption[], selected: Record<string, string[]> = {}) => {
  const update: FinishPlanUpdate = {
    status: 'ready',
    summary: preview(options),
    selected,
    select: () => {},
    conflicts: [],
    error: '',
    retry: () => {},
    input: undefined,
    apply: async () => true
  };
  return renderToStaticMarkup(createElement(FinishPlanChoice, { disabled: false, update }));
};

describe('FinishPlanChoice', () => {
  it('renders nothing when no future workouts can be updated', () => {
    const markup = render([
      {
        key: 'squat/reps',
        label: 'Squat · Set 1 reps',
        source: 'Week 1 · Day 1',
        targets: [{ id: 't1', label: 'Week 2 · Day 1', repeat: true, skipped: true, reason: 'Plans its own reps' }],
        excluded: ['Week 2 · Day 2: a different workout day']
      }
    ]);

    expect(markup).toBe('');
  });

  it('shows only the simple choice without technical details when future workouts match', () => {
    const markup = render([
      {
        key: 'bench/swap',
        label: 'Bench Press · Swap to Incline Press',
        source: 'Week 1 · Day 1',
        targets: [
          { id: 't1', label: 'Week 2 · Upper · Bench Press · different workout day', repeat: false, skipped: false },
          { id: 't2', label: 'Week 3 · Full · Bench Press (exercise 1)', repeat: true, skipped: false, change: 'Bench Press → Incline Press' },
          { id: 't3', label: 'Week 4 · Full · Bench Press (exercise 1)', repeat: true, skipped: true, reason: 'Different set plan' }
        ],
        excluded: ['Week 2 · Upper: a different workout day']
      }
    ]);

    expect(markup).toContain('Update future workouts?');
    expect(markup).toContain('Bench Press · Swap to Incline Press');
    expect(markup).toContain('This workout only');
    expect(markup).toContain('Matching future workouts · 1');
    expect(markup).not.toContain('from Week 1');
    expect(markup).not.toContain('Not offered');
    expect(markup).not.toContain('Choose workouts');
    expect(markup).not.toContain('Unchanged');
    expect(markup).not.toContain('not a linked repeat');
  });

  it('summarizes how many future workouts will be updated once selected', () => {
    const markup = render([
      {
        key: 'bench/swap',
        label: 'Bench Press · Swap to Incline Press',
        targets: [
          { id: 't2', label: 'Week 3 · Full · Bench Press', repeat: true, skipped: false },
          { id: 't3', label: 'Week 5 · Full · Bench Press', repeat: true, skipped: false }
        ]
      }
    ], { 'bench/swap': ['t2', 't3'] });

    expect(markup).toContain('2 future workouts will be updated.');
  });

  it('counts one workout once when two of its exercises change, as the message after saving does', () => {
    const change = (key: string) => ({
      key, label: key, targets: [{ id: `${key}-3`, label: `Week 3 · Push · ${key}`, repeat: true, skipped: false, week: 3, workout: 'Push' }]
    });
    const markup = render([change('bench'), change('row')], { bench: ['bench-3'], row: ['row-3'] });
    expect(markup).toContain('1 future workout will be updated.');
  });

  it('names matching future workouts on a muted second line when week and workout are present', () => {
    const withNames = render([
      {
        key: 'bench/swap',
        label: 'Bench Press · Swap to Incline Press',
        targets: [
          { id: 't2', label: 'Week 3 · Push · Bench Press', repeat: true, skipped: false, week: 3, workout: 'Push' },
          { id: 't3', label: 'Week 5 · Push · Bench Press', repeat: true, skipped: false, week: 5, workout: 'Push' }
        ]
      }
    ]);
    expect(withNames).toContain('Matching future workouts · 2');
    expect(withNames).toContain('<small>Push in weeks 3 and 5</small>');

    const withoutNames = render([
      {
        key: 'bench/swap',
        label: 'Bench Press · Swap to Incline Press',
        targets: [{ id: 't2', label: 'Week 3 · Push · Bench Press', repeat: true, skipped: false }]
      }
    ]);
    expect(withoutNames).toContain('Matching future workouts · 1');
    expect(withoutNames).not.toContain('<small>');
  });
});
