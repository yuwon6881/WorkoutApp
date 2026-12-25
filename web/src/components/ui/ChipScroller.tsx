import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './Button';
import { useReducedMotion, useSelectionMarker } from './Motion';
import { readHorizontalOverflow } from '../useHorizontalOverflow';

/// Builds the nav wrapper classes so overflowing strips only show relevant arrows and fade hidden edges.
export function chipScrollerNavClass(canScrollLeft: boolean, canScrollRight: boolean): string {
  const overflowClass = canScrollLeft || canScrollRight ? ' has-overflow' : '';
  const startClass = canScrollLeft ? ' can-scroll-left' : '';
  const endClass = canScrollRight ? ' can-scroll-right' : '';
  return `filter-chips-nav${overflowClass}${startClass}${endClass}`;
}

export function ChipScroller({
  ariaLabel,
  children,
  resetKey = '',
  activeKey,
  markerKey,
  role = 'group',
  leftLabel = 'Scroll filters left',
  rightLabel = 'Scroll filters right'
}: {
  ariaLabel: string;
  children: ReactNode;
  resetKey?: string;
  /// The selected chip's identity: when it changes, the strip scrolls just far enough to show it.
  activeKey?: string | number;
  /// Fills the chip whose `data-selection-key` this is with one marker that glides between chips,
  /// instead of each chip filling itself.
  markerKey?: string;
  role?: 'group' | 'tablist';
  leftLabel?: string;
  rightLabel?: string;
}) {
  const chipsRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLSpanElement>(null);
  const reducedMotion = useReducedMotion();
  useSelectionMarker(chipsRef, markerRef, markerKey, reducedMotion, resetKey);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const checkScroll = useCallback(() => {
    const element = chipsRef.current;
    if (!element) return;
    const overflow = readHorizontalOverflow(element);
    setCanScrollLeft(overflow.start);
    setCanScrollRight(overflow.end);
  }, []);

  useEffect(() => {
    const element = chipsRef.current;
    if (!element) return;
    element.scrollLeft = 0;
    const frame = window.requestAnimationFrame(checkScroll);
    element.addEventListener('scroll', checkScroll, { passive: true });
    window.addEventListener('resize', checkScroll);
    // The chips grow without the strip changing size (a week added, a label renamed, a font
    // arriving), so each chip is watched too; otherwise an overflowing strip can show no arrow.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(checkScroll);
    observer?.observe(element);
    for (const chip of element.children) observer?.observe(chip);
    return () => {
      window.cancelAnimationFrame(frame);
      element.removeEventListener('scroll', checkScroll);
      window.removeEventListener('resize', checkScroll);
      observer?.disconnect();
    };
  }, [checkScroll, resetKey]);

  // Choosing a chip from elsewhere (a block jumps to its first week) can select one that is out of
  // view. Scrolled by hand, not scrollIntoView, so the page never moves vertically.
  useEffect(() => {
    if (activeKey === undefined) return;
    const element = chipsRef.current;
    const selected = element?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!element || !selected) return;
    const view = element.getBoundingClientRect();
    const chip = (selected.closest('.chip-group') ?? selected).getBoundingClientRect();
    const margin = 12;
    const delta = chip.left < view.left + margin ? chip.left - view.left - margin
      : chip.right > view.right - margin ? chip.right - view.right + margin : 0;
    if (delta !== 0) element.scrollBy({ left: delta, behavior: reducedMotion ? 'auto' : 'smooth' });
  }, [activeKey, resetKey, reducedMotion]);

  /// One press pages by most of what is visible, landing on a chip edge: the first chip cut off
  /// at the far edge becomes the first chip shown, so nothing is skipped and nothing is repeated
  /// more than the chip that was half visible.
  const scroll = (direction: 'left' | 'right') => {
    const element = chipsRef.current;
    if (!element) return;
    const view = element.getBoundingClientRect();
    const chips = [...element.children].filter(chip => chip !== markerRef.current).map(chip => chip.getBoundingClientRect());
    const page = Math.max(element.clientWidth * 0.85, 120);
    let delta = direction === 'right' ? page : -page;
    if (direction === 'right') {
      const cut = chips.find(chip => chip.right > view.right + 1);
      if (cut && cut.left - view.left > 0) delta = Math.min(page, cut.left - view.left);
    } else {
      const cut = [...chips].reverse().find(chip => chip.left < view.left - 1);
      if (cut && view.right - cut.right > 0) delta = -Math.min(page, view.right - cut.right);
    }
    element.scrollBy({ left: delta, behavior: reducedMotion ? 'auto' : 'smooth' });
  };

  // The classes let a strip drop its arrows (and their space) when every chip already fits, and
  // fade only the edge that hides a chip.
  return <div className={chipScrollerNavClass(canScrollLeft, canScrollRight)}>
    <Button presentation="plain" className="filter-nav-btn" aria-label={leftLabel}
      disabled={!canScrollLeft} onClick={() => scroll('left')}>
      <ChevronLeft size={18} />
    </Button>
    <div className="filter-chips" ref={chipsRef} role={role} aria-label={ariaLabel}>
      {children}
      {markerKey !== undefined && <span ref={markerRef} className="selection-indicator-marker chip-marker" aria-hidden="true" />}
    </div>
    <Button presentation="plain" className="filter-nav-btn" aria-label={rightLabel}
      disabled={!canScrollRight} onClick={() => scroll('right')}>
      <ChevronRight size={18} />
    </Button>
  </div>;
}
