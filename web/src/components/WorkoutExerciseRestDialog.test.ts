import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { restOptions } from '../lib/training';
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
    const options = restOptions(180);
    expect(step(render(options[0].value), 'Shorter rest')).toContain('disabled');
    expect(step(render(options.at(-1)!.value), 'Longer rest')).toContain('disabled');
  });

  it('mentions future workouts only when finishing can update them', () => {
    expect(render(180, true)).toContain('update future workouts');
    expect(render(180, false)).not.toContain('future workouts');
  });
});
