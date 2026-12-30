/// After a quick scroll or swipe Chrome (and the Android WebView) keeps a fling running for up to a few
/// seconds, also when nothing moves any more, as after a set row was swiped open or a sheet dragged away.
/// The next touch only ends that fling: the page hears the finger go down and up, but no click follows,
/// so a button pressed right after a swipe or scroll seemed to need a second press. This finishes such a
/// tap. Touching something that is still visibly sliding past keeps its usual meaning, which is to stop it.
const SLOP = 10;
/** Shorter than a press that is held (useHoldRepeat) or the system's own long press. */
const LONGEST_TAP_MS = 400;
/** The browser's own click follows the finger within a few milliseconds. */
const CLICK_WAIT_MS = 80;
/** Longer than any fling lasts. A tap with no swipe this recent is always left to the browser. */
const FLING_LASTS_MS = 5000;
/** A click this late, on a busy phone, belongs to the tap that was already finished here. */
const LATE_CLICK_MS = 700;
/** Slower than this a list has all but stopped, and the finger meant what it landed on. */
const SLIDING_PX_PER_MS = .15;
const SLIDING_WINDOW_MS = 100;
const FOCUSABLE = 'button, a[href], input, select, textarea, summary, [tabindex]';

type Scrolled = { top: number; left: number; at: number; speed: number };
type Press = { id: number; at: number; target: Element };

export function scrollSpeed(before: Scrolled | undefined, top: number, left: number, at: number): number {
  if (!before || at - before.at > SLIDING_WINDOW_MS) return Infinity;
  return Math.hypot(top - before.top, left - before.left) / Math.max(1, at - before.at);
}

const controlOf = (element: Element) => element.closest<HTMLElement>(FOCUSABLE);

/** What the browser would have sent for the rest of the tap, focus included. */
function finishTap(target: Element, x: number, y: number) {
  const at = { bubbles: true, cancelable: true, composed: true, view: window, detail: 1, clientX: x, clientY: y };
  if (target.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }))) {
    const field = controlOf(target);
    if (field) field.focus({ preventScroll: true });
    else (document.activeElement as HTMLElement | null)?.blur?.();
  }
  target.dispatchEvent(new MouseEvent('mouseup', at));
  if (target.isConnected) target.dispatchEvent(new PointerEvent('click', { ...at, pointerType: 'touch' }));
}

export function installTapAfterGlide(): void {
  const scrolled = new WeakMap<EventTarget, Scrolled>();
  let press: Press | null = null;
  let start = { x: 0, y: 0 };
  let dragging = false;
  let draggedAt = -Infinity;
  let unanswered: number | undefined;
  let finishedAt = -Infinity;

  const forget = () => { window.clearTimeout(unanswered); unanswered = undefined; };

  /** Whether the finger landed on something its own list or page is still carrying along. */
  const sliding = (target: Element, now: number) => {
    const moves = (scroller: EventTarget) => {
      const last = scrolled.get(scroller);
      return last !== undefined && now - last.at < SLIDING_WINDOW_MS && last.speed > SLIDING_PX_PER_MS;
    };
    for (let element: Element | null = target; element; element = element.parentElement) {
      if (moves(element)) return true;
      // The dock, the top bar and dialogs stay where they are while the page under them moves.
      if (['fixed', 'sticky'].includes(getComputedStyle(element).position)) return false;
    }
    return moves(document);
  };

  const on = <K extends keyof WindowEventMap>(type: K, heard: (event: WindowEventMap[K]) => void, passive = true) =>
    window.addEventListener(type, heard, { capture: true, passive });

  on('scroll', event => {
    const scroller = event.target;
    const box = scroller === document ? document.scrollingElement : scroller;
    if (!scroller || !(box instanceof Element)) return;
    const { scrollTop: top, scrollLeft: left } = box;
    const at = performance.now();
    scrolled.set(scroller, { top, left, at, speed: scrollSpeed(scrolled.get(scroller), top, left, at) });
  });

  on('pointerdown', event => {
    finishedAt = -Infinity;
    press = null;
    if (event.pointerType !== 'touch' || !event.isPrimary || !(event.target instanceof Element)) return;
    dragging = false;
    start = { x: event.clientX, y: event.clientY };
    const at = performance.now();
    if (at - draggedAt > FLING_LASTS_MS || sliding(event.target, at)) return;
    press = { id: event.pointerId, at, target: event.target };
  });
  on('pointermove', event => {
    if (event.pointerType !== 'touch' || Math.hypot(event.clientX - start.x, event.clientY - start.y) <= SLOP) return;
    press = null;
    dragging = true;
  });
  // The browser took the touch over to scroll with it.
  on('pointercancel', () => { press = null; dragging = true; draggedAt = performance.now(); });
  on('touchend', () => { if (dragging) draggedAt = performance.now(); dragging = false; });
  on('contextmenu', () => { press = null; forget(); });

  on('pointerup', event => {
    const tap = press;
    press = null;
    // Noted here as well: a page turned by the swipe takes the touched element, and its touchend, with it.
    if (dragging) draggedAt = performance.now();
    if (!tap || tap.id !== event.pointerId || performance.now() - tap.at > LONGEST_TAP_MS) return;
    const { clientX: x, clientY: y } = event;
    forget();
    unanswered = window.setTimeout(() => {
      unanswered = undefined;
      // Only what was pressed may answer, never something that has taken its place since.
      const hit = document.elementFromPoint(x, y);
      if (!hit || controlOf(hit) !== controlOf(tap.target) || hit.closest(':disabled')) return;
      finishTap(hit, x, y);
      finishedAt = performance.now();
    }, CLICK_WAIT_MS);
  });

  on('click', event => {
    forget();
    if (!event.isTrusted || performance.now() - finishedAt > LATE_CLICK_MS) return;
    finishedAt = -Infinity;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, false);
}
