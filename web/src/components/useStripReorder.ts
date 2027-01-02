import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { prefersReducedMotion } from '../lib/motion';
import { haptic } from '../lib/platform';

/// Short enough to feel immediate on touch, but distinct from a scroll swipe.
const HOLD_MS = 240;
/// Any movement past this before the hold completes is a scroll, and the hold is abandoned.
const SLOP_PX = 12;
const EDGE_PX = 40;
const EDGE_STEP_PX = 12;
/// How long a dropped tab takes to glide into its new place; matches the strip's CSS transition.
const SETTLE_MS = 180;

type Press = {
  index: number;
  pointerId: number;
  pointerType: string;
  x: number;
  y: number;
  timer?: number;
  active: boolean;
  /// Item centres, left edges and widths in the strip's scroll coordinates, captured when the hold starts.
  centres: number[];
  lefts: number[];
  widths: number[];
  /// The strip's scroll offset when the hold started, so autoscroll keeps the tab under the finger.
  scrollLeft: number;
};

export type StripDrag = { from: number; to: number; settling?: boolean };

/// The order the strip shows while an item is held: the held exercise already sits where it
/// would land, so the lifter sees the result before letting go.
export function previewOrder(count: number, drag: StripDrag | null): number[] {
  const order = Array.from({ length: count }, (_, index) => index);
  if (!drag || drag.from === drag.to) return order;
  const [held] = order.splice(drag.from, 1);
  order.splice(drag.to, 0, held);
  return order;
}

/**
 * How far each tab is drawn from its own place while one is held or settling. The held tab's slot
 * offset applies only once it is dropped (while held it follows the finger through `--drag-x`);
 * the tabs it has passed glide over by its width. Nothing is reordered in the DOM until the drop,
 * so no tab jumps between slots.
 */
export function shiftFor(index: number, drag: StripDrag, widths: number[], lefts: number[]): number {
  const { from, to } = drag;
  if (index === from) {
    if (to === from) return 0;
    return to > from
      ? lefts[to] + widths[to] - (lefts[from] + widths[from])
      : lefts[to] - lefts[from];
  }
  const span = (widths[from] ?? 0) + gapBetween(lefts, widths);
  if (from < to && index > from && index <= to) return -span;
  if (to < from && index >= to && index < from) return span;
  return 0;
}

function gapBetween(lefts: number[], widths: number[]): number {
  return lefts.length > 1 ? Math.max(0, lefts[1] - (lefts[0] + widths[0])) : 0;
}

/// Press and hold a strip item to pick it up, then slide it along the strip. A quick swipe stays a
/// scroll and a tap stays a selection; Alt+arrow keys move the focused item for keyboard users.
export function useStripReorder({
  scrollerRef,
  ids,
  onMove
}: {
  scrollerRef: RefObject<HTMLDivElement | null>;
  ids: readonly string[];
  onMove: (from: number, to: number) => void;
}) {
  const count = ids.length;
  const latestMove = useRef(onMove);
  latestMove.current = onMove;
  const [drag, setDrag] = useState<StripDrag | null>(null);
  // The frame the strip reorders after a drop: transitions are off so tabs already drawn in their
  // new places do not slide again from their old DOM positions.
  const [snapping, setSnapping] = useState(false);
  const metrics = useRef<{ lefts: number[]; widths: number[] }>({ lefts: [], widths: [] });
  const settleTimer = useRef<number | undefined>(undefined);
  const [pressingIndex, setPressingIndex] = useState<number | null>(null);
  const press = useRef<Press | null>(null);
  const suppressClick = useRef(false);

  // Once an item is held the strip must stop panning under the finger.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const block = (event: TouchEvent) => { if (press.current?.active) event.preventDefault(); };
    scroller.addEventListener('touchmove', block, { passive: false });
    return () => scroller.removeEventListener('touchmove', block);
  }, [scrollerRef]);

  useEffect(() => () => {
    if (press.current?.timer) window.clearTimeout(press.current.timer);
    window.clearTimeout(settleTimer.current);
  }, []);

  useLayoutEffect(() => {
    if (!snapping) return;
    const frame = window.requestAnimationFrame(() => setSnapping(false));
    return () => window.cancelAnimationFrame(frame);
  }, [snapping]);

  function itemElement(index: number) {
    return scrollerRef.current?.querySelector<HTMLElement>(`[data-strip-index="${index}"]`) ?? null;
  }

  // The held tab follows every pointer move through a CSS variable rather than a React render.
  function follow(current: Press, clientX: number) {
    const scroller = scrollerRef.current;
    const dx = clientX - current.x + (scroller ? scroller.scrollLeft - current.scrollLeft : 0);
    itemElement(current.index)?.style.setProperty('--drag-x', `${dx}px`);
  }

  function release() {
    if (press.current?.timer) window.clearTimeout(press.current.timer);
    if (press.current) itemElement(press.current.index)?.style.removeProperty('--drag-x');
    press.current = null;
    setPressingIndex(null);
    setDrag(null);
  }

  /// The drop: the held tab glides from the finger into its slot, then the order is committed in the
  /// same frame the transforms are cleared, so the strip ends exactly where it was drawn.
  function drop(current: Press, to: number) {
    press.current = null;
    setPressingIndex(null);
    itemElement(current.index)?.style.removeProperty('--drag-x');
    setDrag({ from: current.index, to, settling: true });
    settleTimer.current = window.setTimeout(() => {
      if (to !== current.index) {
        setSnapping(true);
        onMove(current.index, to);
      }
      setDrag(null);
    }, prefersReducedMotion() ? 0 : SETTLE_MS);
  }

  function measureItems(): { lefts: number[]; widths: number[] } {
    const scroller = scrollerRef.current;
    if (!scroller) return { lefts: [], widths: [] };
    // offsetLeft ignores transforms, so each tab measures where it lives, not where it is drawn.
    const items = [...scroller.querySelectorAll<HTMLElement>('[data-strip-index]')]
      .sort((a, b) => Number(a.dataset.stripIndex) - Number(b.dataset.stripIndex));
    return { lefts: items.map(item => item.offsetLeft), widths: items.map(item => item.offsetWidth) };
  }

  function targetFor(current: Press, clientX: number): number {
    const scroller = scrollerRef.current;
    if (!scroller) return current.index;
    const bounds = scroller.getBoundingClientRect();
    if (clientX < bounds.left + EDGE_PX) scroller.scrollLeft -= EDGE_STEP_PX;
    else if (clientX > bounds.right - EDGE_PX) scroller.scrollLeft += EDGE_STEP_PX;
    // The held tab's own centre, where the finger has carried it, decides the slot it would take.
    const held = current.centres[current.index] + clientX - current.x + scroller.scrollLeft - current.scrollLeft;
    return current.centres.filter((centre, index) => index !== current.index && centre < held).length;
  }

  function activateDrag(pending: Press) {
    pending.active = true;
    const measured = measureItems();
    metrics.current = measured;
    pending.lefts = measured.lefts;
    pending.widths = measured.widths;
    pending.centres = measured.lefts.map((left, index) => left + measured.widths[index] / 2);
    pending.scrollLeft = scrollerRef.current?.scrollLeft ?? 0;
    try { scrollerRef.current?.setPointerCapture(pending.pointerId); } catch { /* pointer left */ }
    haptic('tick');
    setPressingIndex(null);
    setDrag({ from: pending.index, to: pending.index });
  }

  // Global pointer move and up listeners ensure dragging tracks even when the cursor wanders outside the strip container.
  useEffect(() => {
    const handlePointerMove = (event: globalThis.PointerEvent) => {
      const current = press.current;
      if (!current || current.pointerId !== event.pointerId) return;
      const dx = event.clientX - current.x;
      const dy = event.clientY - current.y;
      if (!current.active) {
        if (current.pointerType === 'mouse' && Math.hypot(dx, dy) > 4) {
          if (current.timer) window.clearTimeout(current.timer);
          activateDrag(current);
        } else if (Math.hypot(dx, dy) > SLOP_PX) {
          release();
          return;
        }
      }
      if (current.active) {
        event.preventDefault();
        const to = targetFor(current, event.clientX);
        follow(current, event.clientX);
        setDrag(previous => previous && previous.to === to ? previous : { from: current.index, to });
      }
    };

    const handlePointerUp = (event: globalThis.PointerEvent) => {
      const current = press.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (current.active) {
        suppressClick.current = true;
        drop(current, targetFor(current, event.clientX));
        return;
      }
      release();
    };

    const handlePointerCancel = (event: globalThis.PointerEvent) => {
      if (press.current && press.current.pointerId === event.pointerId) release();
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
    };
  }, [count]);

  function itemProps(index: number) {
    return {
      'data-strip-index': index,
      'data-strip-id': ids[index],
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (count < 2 || (event.pointerType === 'mouse' && event.button !== 0)) return;
        // A tab still gliding into place from the last drop is not picked up again mid-flight.
        if (drag?.settling) return;
        release();
        suppressClick.current = false;
        setPressingIndex(index);
        const pending: Press = {
          index, pointerId: event.pointerId, pointerType: event.pointerType, x: event.clientX, y: event.clientY, active: false,
          centres: [], lefts: [], widths: [], scrollLeft: 0,
          timer: window.setTimeout(() => {
            activateDrag(pending);
          }, HOLD_MS)
        };
        press.current = pending;
      },
      // A long press would otherwise open the browser's context menu or text selection.
      onContextMenu: (event: MouseEvent<HTMLElement>) => { if (press.current) event.preventDefault(); },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (!event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
        const to = index + (event.key === 'ArrowLeft' ? -1 : 1);
        if (to < 0 || to >= count) return;
        event.preventDefault();
        const movedId = ids[index];
        onMove(index, to);
        // Reordering moves the focused node; keep focus on the exercise that was moved.
        window.requestAnimationFrame(() => {
          const tabs = scrollerRef.current?.querySelectorAll<HTMLElement>('[data-strip-id]');
          const target = tabs ? Array.from(tabs).find(node => node.getAttribute('data-strip-id') === movedId) : undefined;
          target?.focus();
        });
      }
    };
  }

  const stripProps = {
    // The release that drops a held exercise must not also select whatever lies under it.
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!suppressClick.current) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    }
  };

  /// The offset each tab is drawn at while one is held or settling (the held tab, until dropped,
  /// follows the finger instead).
  function itemStyle(index: number): CSSProperties | undefined {
    if (!drag || (index === drag.from && !drag.settling)) return undefined;
    const { lefts, widths } = metrics.current;
    return { '--shift-x': `${shiftFor(index, drag, widths, lefts)}px` } as CSSProperties;
  }

  return { drag, snapping, pressingIndex, itemProps, itemStyle, stripProps };
}
