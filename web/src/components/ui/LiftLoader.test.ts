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
