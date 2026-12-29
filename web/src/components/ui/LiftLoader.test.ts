import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LiftLoader } from './LiftLoader';
import { WorkoutStartingContent } from '../WorkoutStarting';

describe('LiftLoader', () => {
  it('is decorative and takes its size class', () => {
    const html = renderToStaticMarkup(createElement(LiftLoader, { size: 'sm' }));
    expect(html).toContain('lift-loader-sm');
    expect(html).toContain('aria-hidden="true"');
  });

  it('is a dumbbell beside words and a barbell on the floor on its own', () => {
    const draw = (size: 'sm' | 'md' | 'lg') => renderToStaticMarkup(createElement(LiftLoader, { size }));
    expect(draw('sm')).not.toContain('lift-loader-floor');
    for (const size of ['md', 'lg'] as const) expect(draw(size).match(/lift-loader-plate/g)).toHaveLength(4);
  });

  it('is loaded by hand while the page is pulled down, and lifts by itself once let go', () => {
    const pulled = (pull?: number) => renderToStaticMarkup(createElement(LiftLoader, { size: 'md', pull }));
    expect(pulled(0.4)).toContain('--lift-pull:0.4');
    expect(pulled(1.6)).toContain('--lift-pull:1');
    expect(pulled(0.4)).toContain('is-held');
    expect(pulled()).not.toContain('is-held');
  });

  it('uses only theme tokens', () => {
    const css = readFileSync(new URL('./LiftLoader.css', import.meta.url), 'utf8');
    expect(css).toContain('var(--accent)');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it('shows while a workout starts, with its status announced', () => {
    const html = renderToStaticMarkup(createElement(WorkoutStartingContent, { name: 'Push' }));
    expect(html).toContain('lift-loader');
    expect(html).toContain('Starting workout');
  });
});
