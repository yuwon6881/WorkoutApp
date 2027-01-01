/// Where each page was left, so Back opens it there again. Kept in memory only: a new launch starts afresh.
const leftAt = new Map<string, number>();
const TAKES_OVER = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
/** A page still filling this long after it opened is waiting for the server, and stays where it is. */
const FILLS_WITHIN_MS = 1500;
let stopWaiting = () => {};

/** Call while the page being left is still drawn: a shorter one would already have moved it. */
export function rememberScroll(page: string) { leftAt.set(page, window.scrollY); }
export function rememberedScroll(page: string) { return leftAt.get(page) ?? 0; }

/// Puts the page that has just been drawn at a height, before it is painted. One that is still too short
/// goes there once it is long enough, in one step, unless the lifter has taken hold of it by then.
export function openScrolledTo(top: number) {
  stopWaiting();
  const go = () => window.scrollTo({ top, behavior: 'instant' });
  const longEnough = () => document.documentElement.scrollHeight - window.innerHeight >= top;
  if (top <= 0 || longEnough()) { go(); return; }
  window.scrollTo({ top: 0, behavior: 'instant' });
  const until = performance.now() + FILLS_WITHIN_MS;
  let frame = 0;
  stopWaiting = () => {
    cancelAnimationFrame(frame);
    for (const type of TAKES_OVER) window.removeEventListener(type, stopWaiting, true);
  };
  for (const type of TAKES_OVER) window.addEventListener(type, stopWaiting, { capture: true, passive: true });
  const wait = () => {
    if (longEnough()) go();
    else if (performance.now() < until) { frame = requestAnimationFrame(wait); return; }
    stopWaiting();
  };
  frame = requestAnimationFrame(wait);
}
