import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { revealInList, scrollContainerOf } from '../lib/revealInList';

/// Which exercise of an editor's list is open. Only one is, so a day stays a list that can be read;
/// a list of one opens it, since there is nothing else to look through. Folding the exercise above
/// the one pressed would slide it off screen, so the pressed heading keeps its place, and an exercise
/// opened near the bottom of the dialog is then brought up far enough to work in.
export function useOpenExercise(ids: readonly string[]) {
  const [openId, setOpenId] = useState<string | null>(ids.length === 1 ? ids[0] : null);
  const pressed = useRef<{ heading: HTMLElement; top: number } | null>(null);

  const toggle = useCallback((id: string, heading: HTMLElement) => {
    pressed.current = { heading, top: heading.getBoundingClientRect().top };
    setOpenId(current => current === id ? null : id);
  }, []);

  useLayoutEffect(() => {
    const anchor = pressed.current;
    pressed.current = null;
    const scroller = anchor && scrollContainerOf(anchor.heading);
    if (!anchor || !scroller) return;
    scroller.scrollTop += anchor.heading.getBoundingClientRect().top - anchor.top;
    const card = anchor.heading.closest<HTMLElement>('[data-exercise-card]');
    if (!openId || !card) return;
    revealInList(scroller, card, card.offsetHeight > scroller.clientHeight ? 'start' : 'nearest',
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
  }, [openId]);

  return { openId, open: setOpenId, toggle };
}
