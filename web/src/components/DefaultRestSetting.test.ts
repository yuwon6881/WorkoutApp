import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DefaultRestSetting, restChoiceLabel } from './DefaultRestSetting';

const preferences = { unit: 'kg' as const, theme: 'dark' as const, restAlerts: false };

describe('DefaultRestSetting', () => {
  it('labels rest choices in minutes and seconds', () => {
    expect(restChoiceLabel(45)).toBe('45 sec');
    expect(restChoiceLabel(90)).toBe('1 min 30 sec');
    expect(restChoiceLabel(180)).toBe('3 min');
  });

  it('shows the account default, 90 seconds when none is stored', () => {
    const html = renderToStaticMarkup(createElement(DefaultRestSetting, { preferences, onPreferences: () => undefined }));
    expect(html).toContain('Default rest');
    expect(html).toContain('Fallback when no rest is set.');
    expect(html).toContain('aria-label="Default rest info"');
    expect(html).toContain('1 min 30 sec');
  });

  it('keeps a stored value that is not one of the choices', () => {
    const html = renderToStaticMarkup(createElement(DefaultRestSetting, { preferences: { ...preferences, restSeconds: 75 }, onPreferences: () => undefined }));
    expect(html).toContain('1 min 15 sec');
  });
});
