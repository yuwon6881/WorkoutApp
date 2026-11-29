/**
 * Moves a list's own scroll position so one of its options is visible, and never the page.
 * `scrollIntoView` walks every scrollable ancestor; a menu reopened before it is positioned still
 * sits at the end of the document, so revealing its remembered option scrolled the whole page there.
 */
export function revealInList(
  list: HTMLElement,
  item: HTMLElement,
  block: 'nearest' | 'center' | 'start' = 'nearest',
  behavior: ScrollBehavior = 'auto'
): void {
  const listBox = list.getBoundingClientRect();
  // A dialog still lifting in is scaled, so screen distances are shorter than the scroll distances
  // they stand for; dividing by the scale keeps an item revealed during the entrance at its place.
  const scale = list.offsetHeight > 0 && listBox.height > 0 ? listBox.height / list.offsetHeight : 1;
  const top = (item.getBoundingClientRect().top - listBox.top) / scale - list.clientTop + list.scrollTop;
  const bottom = top + item.offsetHeight;
  const scrollTo = (value: number) => {
    if (behavior === 'smooth' && typeof list.scrollTo === 'function') list.scrollTo({ top: Math.max(0, value), behavior });
    else list.scrollTop = Math.max(0, value);
  };
  // As scrollIntoView does, the item's scroll margin and the list's scroll padding are kept clear.
  // Floored, so a fractional offset never leaves the item a subpixel above the list's edge.
  if (block === 'start') scrollTo(Math.floor(top - scrollPaddingTop(list) - pixels(getComputedStyle(item).scrollMarginTop)));
  else if (block === 'center') scrollTo(top - (list.clientHeight - item.offsetHeight) / 2);
  else if (top < list.scrollTop) scrollTo(top);
  else if (bottom > list.scrollTop + list.clientHeight) scrollTo(bottom - list.clientHeight);
}

function pixels(value: string | undefined): number {
  const parsed = Number.parseFloat(value ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
}

const scrollPaddingTop = (list: HTMLElement): number => pixels(getComputedStyle(list).scrollPaddingTop);

/** The nearest ancestor that scrolls its content vertically, or null when only the page does. */
export function scrollContainerOf(item: HTMLElement): HTMLElement | null {
  for (let node = item.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/**
 * Reveals an item by scrolling only the container it scrolls in. Inside a dialog `scrollIntoView`
 * also scrolls the dialog's clipped frame, pushing its header out of reach and leaving a gap below
 * the footer that no scroll can undo; the page scrolls only when no container lies in between.
 */
export function revealInScroller(item: HTMLElement, block: 'nearest' | 'center' | 'start', behavior: ScrollBehavior): void {
  const container = scrollContainerOf(item);
  if (container) revealInList(container, item, block, behavior);
  else item.scrollIntoView({ behavior, block, inline: 'nearest' });
}
