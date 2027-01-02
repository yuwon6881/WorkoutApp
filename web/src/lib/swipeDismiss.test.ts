import { describe, expect, it } from 'vitest';
import { shouldDismiss } from './swipeDismiss';

describe('shouldDismiss', () => {
  it('needs 64 px when the finger is slow', () => {
    expect(shouldDismiss(63, .3)).toBe(false);
    expect(shouldDismiss(64, 0)).toBe(true);
    expect(shouldDismiss(-64, 0)).toBe(true);
  });

  it('takes a flick that has set off, either way', () => {
    expect(shouldDismiss(20, 1)).toBe(true);
    expect(shouldDismiss(-20, -1)).toBe(true);
    expect(shouldDismiss(20, .2)).toBe(false);
  });

  it('keeps a message whose finger was bringing it back', () => {
    expect(shouldDismiss(90, -.6)).toBe(false);
    expect(shouldDismiss(-90, .6)).toBe(false);
    expect(shouldDismiss(20, -1)).toBe(false);
  });

  it('keeps one that has hardly moved', () => {
    expect(shouldDismiss(0, 0)).toBe(false);
    expect(shouldDismiss(8, 2)).toBe(false);
  });
});
