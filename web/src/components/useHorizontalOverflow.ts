export interface HorizontalOverflow {
  /** Content is hidden past the leading edge (the row has been scrolled). */
  start: boolean;
  /** Content is hidden past the trailing edge. */
  end: boolean;
}

const NONE: HorizontalOverflow = { start: false, end: false };

/** Sub-pixel scroll positions on zoomed or high-density screens never land exactly on an edge. */
const EDGE_TOLERANCE_PX = 2;

export function readHorizontalOverflow(element: Pick<HTMLElement, 'scrollLeft' | 'scrollWidth' | 'clientWidth'>): HorizontalOverflow {
  const hidden = element.scrollWidth - element.clientWidth;
  if (hidden <= EDGE_TOLERANCE_PX) return NONE;
  return {
    start: element.scrollLeft > EDGE_TOLERANCE_PX,
    end: element.scrollLeft < hidden - EDGE_TOLERANCE_PX
  };
}
