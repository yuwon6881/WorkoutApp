import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { slotItemSummary, type SlotItem } from '../lib/activeSlot';
import type { ProgramSummary, Template } from '../types';
import { ActiveSlotDropZone } from './WorkoutSlotZones';

const push: SlotItem = {
  kind: 'template',
  template: { id: 't1', name: 'Push day', exercises: [{ id: 'e1', sets: [{ warmup: true }, { warmup: false }, { warmup: false }] }] } as unknown as Template
};
const block: SlotItem = {
  kind: 'program',
  program: { id: 'p1', name: 'Hypertrophy block', days: [{ week: 1, isRestDay: false }, { week: 1, isRestDay: true }, { week: 2, isRestDay: false }] } as unknown as ProgramSummary
};

const render = (props: Partial<Parameters<typeof ActiveSlotDropZone>[0]> = {}) => renderToStaticMarkup(createElement(ActiveSlotDropZone, {
  carried: null, over: false, occupied: false, hasLibrary: true, onNewWorkout: () => {}, onAddFromPdf: () => {}, children: null, ...props
}));

describe('the empty active slot', () => {
  it('says nothing is active and how to fill it, without looking like a drop target yet', () => {
    const markup = render();
    expect(markup).toContain('<h3>Nothing active yet</h3>');
    expect(markup).toContain('<strong>Make active</strong>');
    expect(markup).not.toContain('is-target');
    expect(markup).not.toContain('<button');
  });

  it('shows the only saved workout by name and size, with one button that names it', () => {
    const markup = render({ sole: { item: push, busy: false, onActivate: () => {} } });
    expect(markup).toContain('Push day</strong><p>Workout · 1 exercise · 2 sets</p>');
    // The library card below is the one headed by this name; two would read as two workouts.
    expect(markup.match(/<h3>[^<]*/g)).toEqual(['<h3>Nothing active yet']);
    expect(markup).toContain('Make active<span class="sr-only">: Push day</span>');
  });

  it('takes on the carried program and says when to let go', () => {
    const carried = render({ carried: block });
    expect(carried).toContain('<h3>Drop it here</h3>');
    expect(carried).toContain('Hypertrophy block</strong><p>Program · 2 weeks · 2 workout days</p>');
    const over = render({ carried: block, over: true });
    expect(over).toContain('Let go to make it active');
    expect(over).toContain('is-target slot-zone-over');
  });

  it('keeps the resting words in place under a carried card, so the slot keeps its height', () => {
    expect(render({ carried: block })).toContain('active-slot-resting');
  });

  it('offers the two ways to a first workout when nothing is saved', () => {
    const markup = render({ hasLibrary: false });
    expect(markup).toContain('Ready for your first workout');
    expect(markup).toContain('Build a workout');
    expect(markup).toContain('Add from a PDF');
  });

  it('counts weeks, days, exercises and working sets in the singular and plural', () => {
    expect(slotItemSummary(push)).toBe('1 exercise · 2 sets');
    expect(slotItemSummary(block)).toBe('2 weeks · 2 workout days');
  });
});
