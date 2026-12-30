import { useLayoutEffect, type RefObject } from 'react';

/// A coloured band at the top of a dialog stops short of the scrollbar, whose strip belongs to the dialog
/// itself. The dialog's stylesheet draws the band's colour in that strip as a background, and this keeps
/// its height at the band's lower edge as it scrolls away, never above the pinned header.
export function useBandBesideScrollbar(band: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = band.current;
    const dialog = element?.closest('dialog');
    if (!element || !dialog || typeof ResizeObserver === 'undefined') return;
    const header = dialog.querySelector<HTMLElement>(':scope > header');
    const follow = () => {
      const end = Math.max(header?.offsetHeight ?? 0, element.offsetTop + element.offsetHeight - dialog.scrollTop);
      const size = `12px ${Math.round(end)}px`;
      if (dialog.style.backgroundSize !== size) dialog.style.backgroundSize = size;
    };
    const observer = new ResizeObserver(follow);
    observer.observe(element);
    if (header) observer.observe(header);
    dialog.addEventListener('scroll', follow, { passive: true });
    return () => { observer.disconnect(); dialog.removeEventListener('scroll', follow); };
  }, [band]);
}
