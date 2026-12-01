import { describe, expect, it } from 'vitest';
import { MIN_THUMB_HEIGHT, scrollTopForThumb, thumbGeometry } from './pageScrollThumb';

const track = { top: 100, bottom: 700 };

describe('thumbGeometry', () => {
  it('starts at the track top, below the top bar, when the page is at its top', () => {
    expect(thumbGeometry({ scrollTop: 0, scrollHeight: 2000, viewportHeight: 800 }, track)).toEqual({ top: 100, height: 240 });
  });

  it('ends at the track bottom, above the dock, at the end of the page', () => {
    const thumb = thumbGeometry({ scrollTop: 1200, scrollHeight: 2000, viewportHeight: 800 }, track);
    expect(thumb && thumb.top + thumb.height).toBe(700);
  });

  it('keeps a grabbable minimum on a very long page', () => {
    const thumb = thumbGeometry({ scrollTop: 0, scrollHeight: 60000, viewportHeight: 800 }, track);
    expect(thumb).toEqual({ top: 100, height: MIN_THUMB_HEIGHT });
  });

  it('draws nothing when the page does not scroll', () => {
    expect(thumbGeometry({ scrollTop: 0, scrollHeight: 800, viewportHeight: 800 }, track)).toBeNull();
  });

  it('clamps overscroll to the track', () => {
    expect(thumbGeometry({ scrollTop: -40, scrollHeight: 2000, viewportHeight: 800 }, track)?.top).toBe(100);
  });
});

describe('scrollTopForThumb', () => {
  const metrics = { scrollTop: 0, scrollHeight: 60000, viewportHeight: 800 };

  it('maps the ends of the track to the ends of the page', () => {
    expect(scrollTopForThumb(100, 48, metrics, track)).toBe(0);
    expect(scrollTopForThumb(652, 48, metrics, track)).toBe(59200);
  });

  it('clamps drags past either end', () => {
    expect(scrollTopForThumb(0, 48, metrics, track)).toBe(0);
    expect(scrollTopForThumb(900, 48, metrics, track)).toBe(59200);
  });

  it('round-trips with thumbGeometry', () => {
    const at = { ...metrics, scrollTop: 21000 };
    const thumb = thumbGeometry(at, track)!;
    expect(scrollTopForThumb(thumb.top, thumb.height, at, track)).toBeCloseTo(21000);
  });
});
