import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HeroTitle } from './HeroTitle';

const markup = (name: string) => renderToStaticMarkup(createElement(HeroTitle, { name }));

describe('the workout name on the Overview card', () => {
  it('keeps a short name at full size', () => {
    expect(markup('Push A')).toBe('<h2 class="hero-title">Push A</h2>');
  });

  it('steps down for a long name, and for one long word that would break in the middle', () => {
    expect(markup('Lower body strength and conditioning')).toContain('hero-title long');
    expect(markup('Conditioning')).toContain('hero-title long');
  });
});
