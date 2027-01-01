import { describe, expect, it } from 'vitest';
import { mayWarmAhead } from './useWarmParts';

describe('mayWarmAhead', () => {
  it('leaves code nobody asked for alone on a saver or very slow connection', () => {
    expect(mayWarmAhead(false, { saveData: true, effectiveType: '4g' })).toBe(false);
    expect(mayWarmAhead(false, { effectiveType: '2g' })).toBe(false);
    expect(mayWarmAhead(false, { effectiveType: 'slow-2g' })).toBe(false);
  });

  it('warms on an ordinary connection, one the browser says nothing about, and in the app, which has its code on board', () => {
    expect(mayWarmAhead(false, { effectiveType: '4g' })).toBe(true);
    expect(mayWarmAhead(false, undefined)).toBe(true);
    expect(mayWarmAhead(true, { saveData: true, effectiveType: '2g' })).toBe(true);
  });
});
