import { useLayoutEffect, useRef, type RefObject } from 'react';
import { openScrolledTo } from '../../lib/pageScroll';
import { motionTiming, useReducedMotion } from './Motion';

/** Enough to say which side a page came from, and short enough to be over before it is read. */
const ACROSS_PX = 28;
const DOWN_PX = 16;

/// Brings a page in from the side it lies on: a later one from the right, or from below where the
/// navigation is a column. It moves at full strength, never faded, so it can be read from the start.
export function slideIn(page: HTMLElement, step: number, column: boolean): () => void {
  const main = page.closest('main');
  // A page beside the screen must not make the window scroll sideways while it arrives.
  main?.setAttribute('data-page-moving', '');
  const from = column ? `translateY(${step * DOWN_PX}px)` : `translateX(${step * ACROSS_PX}px)`;
  const movement = page.animate([{ transform: from }, { transform: 'none' }], motionTiming('--motion-panel', 300));
  const settle = () => { main?.removeAttribute('data-page-moving'); };
  // Left running it would hold the page in a layer of its own, which fixed content inside is placed by.
  movement.onfinish = () => { movement.cancel(); settle(); };
  return () => { movement.cancel(); settle(); };
}

/// A page that takes another's place inside the same tab, such as a Settings section and its menu: going
/// in comes from the right and going back from the left.
export function usePageStep(page: RefObject<HTMLElement | null>, place: number, column = false) {
  const reduced = useReducedMotion();
  const before = useRef({ place, column });
  useLayoutEffect(() => {
    const step = Math.sign(place - before.current.place);
    const sameLayout = before.current.column === column;
    before.current = { place, column };
    if (!step || !sameLayout || reduced || !page.current) return;
    return slideIn(page.current, step, column);
  }, [place, column]);
}

/// Opens such a page at its top and returns to the one before it where it was left.
export function useStepScroll(place: number) {
  const drawn = useRef(place);
  const leftAt = useRef(new Map<number, number>());
  // Read while the page being left is still the one drawn: in a shorter one the window has moved already.
  if (drawn.current !== place) leftAt.current.set(drawn.current, window.scrollY);
  useLayoutEffect(() => {
    if (drawn.current === place) return;
    const back = place < drawn.current;
    drawn.current = place;
    openScrolledTo(back ? leftAt.current.get(place) ?? 0 : 0);
  }, [place]);
}
