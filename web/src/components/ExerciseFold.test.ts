import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { set } from '../lib/programEditFixtures';
import { ExerciseFold } from './ExerciseFold';

const render = (props: Partial<Parameters<typeof ExerciseFold>[0]> = {}) => renderToStaticMarkup(createElement(ExerciseFold, {
  name: 'Bench press', muscle: 'Chest', sets: [set(), set(), set()], restSeconds: 150, open: false, onToggle: () => {}, ...props
}));

describe('ExerciseFold', () => {
  it('names the exercise, what is planned and whether it is open', () => {
    const markup = render();
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('Bench press');
    expect(markup).toMatch(/3 sets of \d/);
    expect(markup).toContain('2m 30s');
    expect(markup).not.toContain('Edited');
    expect(render({ open: true, edited: true })).toMatch(/aria-expanded="true".*Edited/s);
  });

  it('leaves the rest out when the program states none, rather than guessing one', () => {
    expect(render({ restSeconds: null })).not.toMatch(/rest/i);
  });
});
