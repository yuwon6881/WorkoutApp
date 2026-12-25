import { useLayoutEffect, useRef, type RefObject } from 'react';
import { glideTo } from '../../lib/glide';
import { useReducedMotion } from './Motion';

const GLIDE_MS = 190;

/// The fill behind the row being pointed at in a dropdown or a menu: one object that glides between
/// rows instead of a fill that blinks from one to the next. A list names its row (`activeId`); a menu
/// moves focus, so there it is the focused row, once a pointer or a key has really gone to it: the
/// focus a menu opens with is for screen readers and would read as a choice already made.
export function usePanelHighlight(scrollRef: RefObject<HTMLElement | null>, activeId: string | undefined) {
  const marker = useRef<HTMLSpanElement>(null);
  const shown = useRef(false);
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const fill = marker.current;
    if (!scroller || !fill) return;
    const place = (row: HTMLElement | null) => {
      fill.toggleAttribute('data-shown', Boolean(row));
      if (!row) { shown.current = false; return; }
      fill.toggleAttribute('data-destructive', row.classList.contains('ui-menu-item-destructive'));
      const box = { left: row.offsetLeft, top: row.offsetTop, width: row.offsetWidth, height: row.offsetHeight };
      glideTo(fill, box, shown.current && !reduced ? GLIDE_MS : null);
      shown.current = true;
    };
    const focused = () => {
      const row = scroller.contains(document.activeElement) ? document.activeElement : null;
      return row instanceof HTMLElement && row.matches('[role=menuitem]:is(:hover, :focus-visible)') ? row : null;
    };
    const current = () => (activeId ? document.getElementById(activeId) : focused());
    place(current());
    const follow = () => place(current());
    // The panel is measured before it is placed, so its rows take their final width a moment later.
    const observer = new ResizeObserver(() => {
      const row = current();
      if (row && row.offsetWidth !== fill.offsetWidth) { shown.current = false; place(row); }
    });
    observer.observe(scroller);
    scroller.addEventListener('focusin', follow);
    scroller.addEventListener('focusout', follow);
    return () => {
      observer.disconnect();
      scroller.removeEventListener('focusin', follow);
      scroller.removeEventListener('focusout', follow);
    };
  }, [activeId, reduced, scrollRef]);

  return marker;
}
