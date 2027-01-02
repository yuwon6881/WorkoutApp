import { describe, expect, it } from 'vitest';
import { clearsToast } from './toastPush';

describe('a press on a brief message', () => {
  it('clears it with a tap, however long', () => {
    expect(clearsToast(0, 0, 60)).toBe(true);
    expect(clearsToast(3, -4, 900)).toBe(true);
  });

  it('clears it with a push up, or a shorter flick', () => {
    expect(clearsToast(6, -28, 900)).toBe(true);
    expect(clearsToast(6, -12, 200)).toBe(true);
  });

  it('lets it settle back after a short slow push, sideways or down', () => {
    expect(clearsToast(0, -20, 900)).toBe(false);
    expect(clearsToast(60, 0, 200)).toBe(false);
    expect(clearsToast(0, 60, 100)).toBe(false);
  });
});
