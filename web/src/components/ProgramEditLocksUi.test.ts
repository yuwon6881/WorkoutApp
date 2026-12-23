import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { programEditLocks } from '../lib/programEditLocks';
import { activeProgram, baseDraft } from '../lib/programEditFixtures';
import { DraftOutline } from './ImportDraftTree';

const noop = async () => {};

function render(currentWeek: number, passed: Parameters<typeof activeProgram>[1] = {}, openDayId: string | null = null, draft = baseDraft()) {
  const locks = programEditLocks(activeProgram(currentWeek, passed), openDayId);
  return renderToStaticMarkup(createElement(DraftOutline, {
    draft, expandedDay: null, setExpandedDay: () => {}, exercises: [], onDayChange: noop, onDraftChange: noop,
    editorMode: 'custom', actionLabel: 'Save changes', locks
  }));
}

describe('DraftOutline over an activated program', () => {
  it('shows nothing locked when no lock is supplied', () => {
    const markup = renderToStaticMarkup(createElement(DraftOutline, {
      draft: baseDraft(), expandedDay: null, setExpandedDay: () => {}, exercises: [], onDayChange: noop, onDraftChange: noop, editorMode: 'custom'
    }));
    expect(markup).not.toContain('pdl-lock-tag');
    expect(markup).not.toContain('has passed days');
    expect(markup).toContain('aria-label="Add workout day"');
    expect(markup).toContain('Reorder W1A');
    expect(markup).toContain('Actions for week 1');
  });

  it('marks passed days, hides their handles and menus, and keeps pending days movable', () => {
    const markup = render(1, { w1a: 'completed' });
    expect(markup).toContain('pdl-lock-tag');
    expect(markup).toContain('Done');
    expect(markup).not.toContain('Reorder W1A');
    expect(markup).not.toContain('Actions for W1A');
    expect(markup).toContain('Reorder W1B');
    expect(markup).toContain('Actions for W1B');
    expect(markup).toContain('aria-label="Add workout day"');
  });

  it('opens on the week being trained rather than the first one', () => {
    const markup = render(2);
    expect(markup).toContain('W2A');
    expect(markup).not.toContain('W1A');
  });

  it('seals the week list of an earlier week: no handles, no menus, no add-day actions', () => {
    // Only week one is left to show, and it is wholly past.
    const markup = render(2, {}, null, { ...baseDraft(), workouts: baseDraft().workouts.filter(day => day.week === 1) });
    expect(markup).not.toContain('Reorder W1A');
    expect(markup).not.toContain('Reorder W1B');
    expect(markup).not.toContain('Actions for W1B');
    expect(markup).not.toContain('aria-label="Add workout day"');
    expect(markup).not.toContain('aria-label="Add rest day"');
    expect(markup.match(/pdl-lock-tag/g)?.length).toBe(3);
  });

  it('marks week chips that hold passed days and leaves future weeks plain', () => {
    const markup = render(2, { w2a: 'completed' });
    expect(markup).toContain('Week 1<span class="sr-only"> (read-only)</span>');
    expect(markup).toContain('Week 2<span class="sr-only"> (has passed days)</span>');
    expect(markup).toContain('Week 3');
  });

  it('labels a skipped day and a passed rest day', () => {
    const markup = render(1, { w1a: 'skipped', w1r: 'rest_passed' });
    expect(markup).toContain('Skipped');
    expect(markup).toContain('Rest done');
  });

  it('removes the delete action from the week that holds history', () => {
    expect(render(2, { w2a: 'completed' })).not.toContain('Actions for week');
  });

  it('protects the week of an open workout without making its day read-only', () => {
    const markup = render(1, {}, 'w1a');
    expect(markup).toContain('has a workout in progress');
    expect(markup).not.toContain('Actions for week 1');
    expect(markup).toContain('Reorder W1A');
    expect(markup).toContain('aria-label="Add workout day"');
  });

  it('exposes the locked block and the day’s status to assistive technology', () => {
    const markup = render(1, { w1a: 'completed' });
    expect(markup).toContain('Block 1 (has passed days)');
    expect(markup).not.toContain('Actions for Block 1');
    expect(markup).toContain('aria-label="W1A, Done, read-only"');
  });
});
