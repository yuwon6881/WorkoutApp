import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LONGEST_REST_SECONDS, restOptions, steppedRest } from '../lib/training';
import { WorkoutExerciseRestDialog } from './WorkoutExerciseRestDialog';

function render(seconds: number, canUpdateProgram = false) {
  return renderToStaticMarkup(createElement(WorkoutExerciseRestDialog, {
    name: 'Bench Press', seconds, canUpdateProgram, onChange: () => {}, onClose: () => {}
  }));
}
const step = (html: string, label: string) => html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? '';

describe('WorkoutExerciseRestDialog', () => {
  it('offers a step either way around the current rest', () => {
    const html = render(180);
    expect(step(html, 'Shorter rest')).not.toContain('disabled');
    expect(step(html, 'Longer rest')).not.toContain('disabled');
  });

  it('stops stepping at the shortest and longest rest', () => {
    expect(step(render(0), 'Shorter rest')).toContain('disabled');
    expect(step(render(LONGEST_REST_SECONDS), 'Longer rest')).toContain('disabled');
    // A plan can print a longer rest than the steps reach: it can only come down.
    expect(step(render(900), 'Longer rest')).toContain('disabled');
    expect(step(render(900), 'Shorter rest')).not.toContain('disabled');
  });

  it('moves by quarter minutes, back onto the grid from a rest off it', () => {
    expect([steppedRest(150, 1), steppedRest(150, -1)]).toEqual([165, 135]);
    expect([steppedRest(100, 1), steppedRest(100, -1)]).toEqual([105, 90]);
    expect([steppedRest(0, -1), steppedRest(LONGEST_REST_SECONDS, 1)]).toEqual([0, LONGEST_REST_SECONDS]);
  });

  it('offers every usual length at once and marks the one in use', () => {
    const pressed = (html: string) => [...html.matchAll(/<button[^>]*aria-pressed="true"[^>]*>([^<]*)</g)].map(match => match[1]);
    const html = render(150);
    for (const { label } of restOptions()) expect(html).toContain(`>${label}</button>`);
    expect(pressed(html)).toEqual(['2m 30s']);
    expect(pressed(render(165))).toEqual([]);
  });

  it('mentions future workouts only when finishing can update them', () => {
    expect(render(180, true)).toContain('update future workouts');
    expect(render(180, false)).not.toContain('future workouts');
  });
});
