/// How far along one axis an element is drawn from its place right now, which is partway when a gesture
/// catches it still settling. Null where the browser cannot say.
export function shiftOf(element: Element | null | undefined, axis: 'x' | 'y'): number | null {
  if (!element || typeof getComputedStyle !== 'function' || typeof DOMMatrixReadOnly !== 'function') return null;
  const at = new DOMMatrixReadOnly(getComputedStyle(element).transform);
  return axis === 'x' ? at.m41 : at.m42;
}
