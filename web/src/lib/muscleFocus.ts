/**
 * Crops the body map onto one muscle. The crop is derived from the plate geometry itself, so a
 * reshaped plate can never leave its zoomed view pointing at the wrong place.
 */

export type BodySide = 'front' | 'back';
export type ViewBox = { x: number; y: number; width: number; height: number };

/// Where a muscle reads best when only one side can be shown.
export const MUSCLE_SIDE: Record<string, BodySide> = {
  Neck: 'front', Traps: 'back', Shoulders: 'front', Chest: 'front', Back: 'back',
  Biceps: 'front', Triceps: 'back', Forearms: 'front', Core: 'front', Glutes: 'back', Abductors: 'back',
  Quads: 'front', Hamstrings: 'back', Adductors: 'front', Calves: 'back'
};

/// Limb muscles are drawn on both sides of the body, far apart. Framing both would zoom out to the
/// whole torso, so these frame the figure's left limb alone.
const ONE_LIMB = new Set(['Shoulders', 'Biceps', 'Triceps', 'Forearms', 'Quads', 'Hamstrings', 'Calves']);

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

function boundsOf(path: string): Bounds | null {
  let bounds: Bounds | null = null;
  // Plates use absolute commands with plain x/y pairs; control points only widen the box slightly.
  for (const [, x, y] of path.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)) {
    const px = Number(x);
    const py = Number(y);
    bounds = bounds
      ? { minX: Math.min(bounds.minX, px), minY: Math.min(bounds.minY, py), maxX: Math.max(bounds.maxX, px), maxY: Math.max(bounds.maxY, py) }
      : { minX: px, minY: py, maxX: px, maxY: py };
  }
  return bounds;
}

function merge(left: Bounds | null, right: Bounds | null): Bounds | null {
  if (!left) return right;
  if (!right) return left;
  return {
    minX: Math.min(left.minX, right.minX), minY: Math.min(left.minY, right.minY),
    maxX: Math.max(left.maxX, right.maxX), maxY: Math.max(left.maxY, right.maxY)
  };
}

// Plates are fixed artwork, so each muscle's crop is parsed once; hovering re-renders every thumb.
const regionBoundsCache = new Map<string, Bounds | null>();

function regionBounds(muscle: string, path: string, centreX: number, centered = false): Bounds | null {
  const key = `${muscle}|${centered ? 1 : 0}|${path}`;
  if (regionBoundsCache.has(key)) return regionBoundsCache.get(key) ?? null;
  const bounds = measureRegion(muscle, path, centreX, centered);
  regionBoundsCache.set(key, bounds);
  return bounds;
}

function measureRegion(muscle: string, path: string, centreX: number, centered: boolean): Bounds | null {
  const subpaths = path.split('M').slice(1).map(part => `M${part}`);
  const limb = centered ? false : ONE_LIMB.has(muscle);
  let bounds: Bounds | null = null;
  for (const subpath of subpaths) {
    const part = boundsOf(subpath);
    if (!part) continue;
    if (limb && part.minX >= centreX) continue;
    bounds = merge(bounds, part);
  }
  return bounds;
}

/**
 * A view box around the muscle with breathing room, widened to `aspect` (width / height) and never
 * smaller than `minShare` of the figure's width on its short edge, so small plates are shown with enough surrounding body
 * to be recognisable. When `centered` is true, frames the full horizontal body width centered at
 * the midline, showing both limbs and ~1/3 to 1/2 of the body height.
 */
export function focusViewBox(muscle: string, path: string, aspect: number, frame: ViewBox,
  { padding = 0.35, minShare = 0.32, centered = false }: { padding?: number; minShare?: number; centered?: boolean } = {}): ViewBox {
  const bounds = regionBounds(muscle, path, middleOf(frame), centered);
  const minSize = frame.width * minShare;
  if (!bounds) return frame;

  if (centered) {
    const width = frame.width;
    const height = Math.min(frame.height, Math.max(minSize, width / aspect));
    const centreY = (bounds.minY + bounds.maxY) / 2;
    const y = Math.min(Math.max(centreY - height / 2, frame.y), frame.y + frame.height - height);
    return { x: frame.x, y: round(y), width: round(width), height: round(height) };
  }

  const centreX = (bounds.minX + bounds.maxX) / 2;
  const centreY = (bounds.minY + bounds.maxY) / 2;
  let width = (bounds.maxX - bounds.minX) * (1 + padding * 2);
  let height = (bounds.maxY - bounds.minY) * (1 + padding * 2);
  if (width / height < aspect) width = height * aspect;
  else height = width / aspect;
  if (Math.min(width, height) < minSize) {
    const scale = minSize / Math.min(width, height);
    width *= scale;
    height *= scale;
  }
  width = Math.min(width, frame.width);
  height = Math.min(height, frame.height);
  const x = Math.min(Math.max(centreX - width / 2, frame.x), frame.x + frame.width - width);
  const y = Math.min(Math.max(centreY - height / 2, frame.y), frame.y + frame.height - height);
  return { x: round(x), y: round(y), width: round(width), height: round(height) };
}

/**
 * One crop for a whole workout: the body's full width at `aspect` (width / height), centred on every
 * trained plate, so an upper day frames the torso and a lower day the legs. A day that spans more
 * than the crop shows the whole figure.
 */
export function figureViewBox(paths: readonly string[], aspect: number, frame: ViewBox): ViewBox {
  const bounds = paths.reduce<Bounds | null>((all, path) => merge(all, regionBounds('figure', path, middleOf(frame), true)), null);
  if (!bounds) return frame;
  const height = Math.min(frame.height, frame.width / aspect);
  if (bounds.maxY - bounds.minY > height) return frame;
  const y = Math.min(Math.max((bounds.minY + bounds.maxY - height) / 2, frame.y), frame.y + frame.height - height);
  return { x: frame.x, y: round(y), width: round(frame.width), height: round(height) };
}

const middleOf = (frame: ViewBox) => frame.x + frame.width / 2;

const round = (value: number) => Math.round(value * 10) / 10;

export function parseViewBox(value: string): ViewBox {
  const [x, y, width, height] = value.split(/\s+/).map(Number);
  return { x, y, width, height };
}

export function formatViewBox(box: ViewBox): string {
  return `${box.x} ${box.y} ${box.width} ${box.height}`;
}
