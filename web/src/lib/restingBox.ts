type Box = Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>;

/** Layout works in 64ths of a pixel, so rounding to one undoes the scale exactly. */
const settle = (value: number) => Math.round(value * 64) / 64;

/** The box an element scaled about its centre has once it is back to full size. */
export function unscaled(box: Box, scale: number): Box {
  if (!(scale > 0) || scale === 1) return box;
  const width = settle(box.width / scale);
  const height = settle(box.height / scale);
  return { left: settle(box.left - (width - box.width) / 2), top: settle(box.top - (height - box.height) / 2), width, height };
}

/// Where a control is when nobody is pressing it. A menu opens on the click, while its button is still
/// springing back (lib/pressMotion.ts), and must not be placed against the shrunken button.
export function restingBox(element: Element): DOMRect {
  const { left, top, width, height } = unscaled(element.getBoundingClientRect(), Number.parseFloat(getComputedStyle(element).scale));
  return new DOMRect(left, top, width, height);
}
