/// The one way a marker moves to a new choice, shared by the tabs, the segmented controls, the filter
/// chips and the row under the pointer in a dropdown: the edge facing the choice sets off first and
/// the other catches up, so the marker stretches towards it and settles.
export type MarkerBox = { left: number; top: number; width: number; height: number };

const LEAD = .86;
const TRAIL = .22;
const HALFWAY = .42;

/** The marker's shape in mid-flight: past most of the way in front, barely started behind. */
export function stretched(from: MarkerBox, to: MarkerBox): MarkerBox {
  const edges = (start: number, size: number, end: number, endSize: number): [number, number] => {
    const forward = end + endSize / 2 >= start + size / 2;
    const near = start + (end - start) * (forward ? TRAIL : LEAD);
    const far = start + size + (end + endSize - start - size) * (forward ? LEAD : TRAIL);
    return [near, far - near];
  };
  const [left, width] = edges(from.left, from.width, to.left, to.width);
  const [top, height] = edges(from.top, from.height, to.top, to.height);
  return { left, top, width, height };
}

/** Where `item` lies inside its positioned `container`, by layout alone, so nothing that is animating
 *  shifts it. A section between the two is what the item's own offsets count from, so its place is added. */
export function boxWithin(container: HTMLElement, item: HTMLElement): MarkerBox {
  let { offsetLeft: left, offsetTop: top } = item;
  for (let section = item.offsetParent as HTMLElement | null; section && section !== container; section = section.offsetParent as HTMLElement | null) {
    left += section.offsetLeft + section.clientLeft;
    top += section.offsetTop + section.clientTop;
  }
  return { left, top, width: item.offsetWidth, height: item.offsetHeight };
}

/** The shape of `box`, for a marker laid out at the size of `laid`. Only its transform says where it is and
 *  how far it stretches, so a page arriving at the same time never holds the movement up. */
export const drawnAs = (box: MarkerBox, laid: MarkerBox) =>
  `translate(${box.left}px, ${box.top}px) scale(${box.width / (laid.width || 1)}, ${box.height / (laid.height || 1)})`;

/** Where the marker is drawn now, which is partway along when it is caught mid-flight. */
function boxOf(marker: HTMLElement): MarkerBox {
  const style = getComputedStyle(marker);
  const at = new DOMMatrixReadOnly(style.transform);
  return { left: at.m41, top: at.m42, width: Number.parseFloat(style.width) * at.m11, height: Number.parseFloat(style.height) * at.m22 };
}

/** Puts the marker on `to`: at once, or gliding from wherever it is over `duration`. */
export function glideTo(marker: HTMLElement, to: MarkerBox, duration: number | null): void {
  const from = duration ? boxOf(marker) : null;
  for (const running of marker.getAnimations?.() ?? []) running.cancel();
  Object.assign(marker.style, { width: `${to.width}px`, height: `${to.height}px`, transformOrigin: '0 0', transform: `translate(${to.left}px, ${to.top}px)` });
  if (!duration || !from || (from.left === to.left && from.top === to.top && from.width === to.width && from.height === to.height)) return;
  marker.animate([
    { transform: drawnAs(from, to), easing: 'cubic-bezier(.3,.2,.4,1)' },
    { transform: drawnAs(stretched(from, to), to), offset: HALFWAY, easing: 'cubic-bezier(.2,1.25,.4,1)' },
    { transform: drawnAs(to, to) }
  ], { duration });
}
