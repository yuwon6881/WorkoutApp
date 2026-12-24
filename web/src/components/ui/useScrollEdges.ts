import { useLayoutEffect, type RefObject } from 'react';

/// Marks a scroller with `data-above` and `data-below` while content waits past that edge, so its
/// stylesheet can fade the edge instead of cutting a row in half.
export function useScrollEdges(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const scroller = ref.current;
    if (!scroller) return;
    const read = () => {
      scroller.toggleAttribute('data-above', scroller.scrollTop > 1);
      scroller.toggleAttribute('data-below', scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1);
    };
    read();
    scroller.addEventListener('scroll', read, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(scroller);
    return () => { scroller.removeEventListener('scroll', read); observer?.disconnect(); };
  }, [ref]);
}
