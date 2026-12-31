import { describe, expect, it } from 'vitest';
import { foldOnto, type RestLayout } from './useRestFold';

/** The bar of a 390 x 844 phone, 152 px high, and the full screen over it. */
const bar: RestLayout = {
  bounds: { left: 0, top: 692, width: 390, height: 152 },
  clock: { left: 16, top: 708, width: 130, height: 60, fontSize: 60, indent: 0 },
  button: { left: 16, top: 782, width: 107, height: 48 }
};
const screen: RestLayout = {
  bounds: { left: 0, top: 0, width: 390, height: 844 },
  clock: { left: 45, top: 280, width: 300, height: 150, fontSize: 150, indent: -8 },
  button: { left: 16, top: 760, width: 107, height: 60 }
};
const px = (value: string) => Number.parseFloat(value);

describe('the full-screen rest folding onto its bar', () => {
  it('is cut to the box of the bar', () => {
    expect(foldOnto(bar, screen)['--bar-inset']).toBe('692px 0px 0px 0px');
    // A phone turned on its side has a bar narrower than the window.
    const turned = { ...bar, bounds: { left: 47, top: 300, width: 750, height: 68 } };
    const wide = { ...screen, bounds: { left: 0, top: 0, width: 844, height: 390 } };
    expect(foldOnto(turned, wide)['--bar-inset']).toBe('300px 47px 22px 47px');
  });

  it('puts the first digit, the size and the middle of the clock where the bar has them', () => {
    const vars = foldOnto(bar, screen);
    const scale = Number(vars['--bar-clock-scale']);
    const { clock } = screen;
    expect(clock.fontSize * scale).toBeCloseTo(60);
    expect(clock.left + px(vars['--bar-clock-x']) + clock.indent * scale).toBeCloseTo(16);
    expect(clock.top + px(vars['--bar-clock-y']) + clock.height * scale / 2).toBeCloseTo(738);
  });

  it('brings the taller buttons down onto the middle of the bar’s own', () => {
    expect(foldOnto(bar, screen)['--bar-buttons-y']).toBe('16px');
  });
});
