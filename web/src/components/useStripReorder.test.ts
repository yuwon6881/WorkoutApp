import { describe, expect, it } from 'vitest';
import { previewOrder, shiftFor } from './useStripReorder';

// Four tabs, 150px wide (the second is 200px), 4px apart.
const widths = [150, 200, 150, 150];
const lefts = [0, 154, 358, 512];

describe('shiftFor', () => {
  it('slides the tabs a held tab passes over by its width and gap', () => {
    const drag = { from: 0, to: 2 };
    expect([1, 2, 3].map(index => shiftFor(index, drag, widths, lefts))).toEqual([-154, -154, 0]);
    const back = { from: 3, to: 1 };
    expect([0, 1, 2].map(index => shiftFor(index, back, widths, lefts))).toEqual([0, 154, 154]);
  });

  it('lands a dropped tab exactly where the tabs it passed made room', () => {
    // Moving right, its right edge meets the old right edge of the last tab passed.
    expect(shiftFor(0, { from: 0, to: 2 }, widths, lefts)).toBe(358 + 150 - 150);
    // Moving left, its left edge takes the left edge of the first tab passed.
    expect(shiftFor(3, { from: 3, to: 1 }, widths, lefts)).toBe(154 - 512);
    expect(shiftFor(1, { from: 1, to: 1 }, widths, lefts)).toBe(0);
  });

  it('matches the order the drop commits', () => {
    expect(previewOrder(4, { from: 0, to: 2 })).toEqual([1, 2, 0, 3]);
  });
});
