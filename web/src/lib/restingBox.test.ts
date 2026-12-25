import { describe, expect, it } from 'vitest';
import { unscaled } from './restingBox';

describe('unscaled', () => {
  const resting = { left: 812.984375, top: 79, width: 44, height: 44 };
  const pressed = (scale: number) => ({
    left: resting.left + resting.width * (1 - scale) / 2, top: resting.top + resting.height * (1 - scale) / 2,
    width: resting.width * scale, height: resting.height * scale
  });

  it('gives back the exact resting box at any point of a press', () => {
    for (const scale of [.93, .9561, .995, 1.0043]) expect(unscaled(pressed(scale), scale)).toEqual(resting);
  });

  it('leaves an unscaled element alone', () => {
    expect(unscaled(resting, Number.NaN)).toBe(resting);
    expect(unscaled(resting, 1)).toBe(resting);
  });
});
