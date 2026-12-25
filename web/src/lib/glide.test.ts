import { describe, expect, it } from 'vitest';
import { stretched } from './glide';

const tab = (left: number, width = 80) => ({ left, top: 0, width, height: 36 });

describe('stretched', () => {
  it('reaches towards a choice on the right with its right edge', () => {
    const middle = stretched(tab(0), tab(200));
    expect(middle.width).toBeGreaterThan(80);
    expect(middle.left + middle.width).toBeGreaterThan(200);
    expect(middle.left).toBeLessThan(100);
  });

  it('reaches towards a choice on the left with its left edge', () => {
    const middle = stretched(tab(200), tab(0));
    expect(middle.left).toBeLessThan(80);
    expect(middle.left + middle.width).toBeGreaterThan(200);
  });

  it('never leaves the space between the two choices', () => {
    for (const [from, to] of [[tab(0, 60), tab(300, 120)], [tab(300, 120), tab(0, 60)]]) {
      const middle = stretched(from, to);
      expect(middle.left).toBeGreaterThanOrEqual(Math.min(from.left, to.left));
      expect(middle.left + middle.width).toBeLessThanOrEqual(Math.max(from.left + from.width, to.left + to.width));
    }
  });

  it('stays on its line when only the other axis changes', () => {
    const middle = stretched({ left: 6, top: 0, width: 200, height: 36 }, { left: 6, top: 111, width: 200, height: 36 });
    expect(middle).toMatchObject({ left: 6, width: 200 });
    expect(middle.height).toBeGreaterThan(36);
  });
});
