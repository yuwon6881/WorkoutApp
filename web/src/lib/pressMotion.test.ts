import { describe, expect, it } from 'vitest';
import { leavesWhenPressed, pressScale } from './pressMotion';

const box = (width: number, height: number) => ({ left: 0, top: 0, right: width, bottom: height, width, height });

describe('pressScale', () => {
  it('sinks a wide button no further than a narrow one, in pixels', () => {
    expect(120 * (1 - pressScale(120, 44))).toBeCloseTo(6);
    expect(360 * (1 - pressScale(360, 56))).toBeCloseTo(6);
  });

  it('keeps an icon button legible and a whole row visibly moving', () => {
    expect(pressScale(36, 36)).toBe(.93);
    expect(pressScale(1200, 72)).toBe(.988);
  });

  it('leaves a control with no size alone', () => {
    expect(pressScale(0, 0)).toBe(1);
  });
});

describe('leavesWhenPressed', () => {
  it('keeps a control full size under a tap made at its edge, so shrinking never loses the tap', () => {
    const button = box(200, 44);
    const scale = pressScale(200, 44);
    expect(leavesWhenPressed(button, 1, 22, scale)).toBe(true);
    expect(leavesWhenPressed(button, 199, 22, scale)).toBe(true);
    expect(leavesWhenPressed(button, 100, .5, scale)).toBe(true);
    expect(leavesWhenPressed(button, 100, 22, scale)).toBe(false);
    expect(leavesWhenPressed(button, 6, 6, scale)).toBe(false);
  });
});
