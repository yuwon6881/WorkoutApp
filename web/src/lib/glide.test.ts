import { describe, expect, it } from 'vitest';
import { boxWithin, drawnAs, stretched } from './glide';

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

describe('drawnAs', () => {
  it('stretches a marker laid out at its new size back to the box it is drawn as', () => {
    expect(drawnAs({ left: 10, top: 4, width: 60, height: 36 }, tab(200, 120))).toBe('translate(10px, 4px) scale(0.5, 1)');
  });

  it('never divides by a marker that has no size yet', () => {
    expect(drawnAs(tab(0), { left: 0, top: 0, width: 0, height: 0 })).toBe('translate(0px, 0px) scale(80, 36)');
  });
});

describe('boxWithin', () => {
  const placed = (left: number, top: number, offsetParent: unknown = null, border = 0) => ({
    offsetLeft: left, offsetTop: top, offsetWidth: 374, offsetHeight: 52, clientLeft: 0, clientTop: border, offsetParent
  }) as HTMLElement;
  const list = placed(0, 43, placed(0, 0));

  it('takes a row straight from the list it counts from', () => {
    expect(boxWithin(list, placed(8, 55, list))).toEqual({ left: 8, top: 55, width: 374, height: 52 });
  });

  it('adds the place of a section, edge included, that the row counts from instead', () => {
    const section = placed(8, 113, list, 1);
    expect(boxWithin(list, placed(0, 406, section))).toEqual({ left: 8, top: 520, width: 374, height: 52 });
  });
});
