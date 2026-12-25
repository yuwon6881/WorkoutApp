import { describe, expect, it } from 'vitest';
import { FRONT_PARTS, HAND, SKULL } from './bodyMapFrontPaths';
import { BACK_PARTS } from './bodyMapBackPaths';
import { BACK_FIBRES, FRONT_FIBRES } from './bodyMapFibres';
import { BODY_MAP_VIEW_BOX, FIGURES, SILHOUETTE } from './bodyMapPaths';

/// Mirrors `MuscleRegions.All` in api/Services/MuscleAttribution.cs. A region key that is not on
/// this list is a shape nothing can ever fill, and a name the server credits with no shape here is
/// coverage the map silently drops.
const CANONICAL = [
  'Neck', 'Traps', 'Shoulders', 'Chest', 'Back', 'Biceps', 'Triceps',
  'Forearms', 'Core', 'Glutes', 'Abductors', 'Quads', 'Hamstrings', 'Adductors', 'Calves'
];

type Point = { x: number; y: number };

const [, , viewWidth, viewHeight] = BODY_MAP_VIEW_BOX.split(' ').map(Number);
const centre = viewWidth / 2;

function coordinates(path: string): Point[] {
  return [...path.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)]
    .map(match => ({ x: Number(match[1]), y: Number(match[2]) }));
}

const subpaths = (path: string) => path.split('M').slice(1).map(part => `M${part}`.trim());
const allRegions = [...Object.entries(FIGURES.front.regions), ...Object.entries(FIGURES.back.regions)];

/// A closed plate as the polygon its curves pass through, four steps to a curve.
function polygon(plate: string): Point[] {
  const [start, ...rest] = coordinates(plate);
  const points = [start];
  for (let index = 0; index < rest.length; index += 3) {
    const from = points[points.length - 1];
    const [first, second, to] = rest.slice(index, index + 3);
    for (const t of [0.25, 0.5, 0.75, 1]) {
      const u = 1 - t;
      const along = (axis: 'x' | 'y') => u ** 3 * from[axis] + 3 * u * u * t * first[axis] + 3 * u * t * t * second[axis] + t ** 3 * to[axis];
      points.push({ x: along('x'), y: along('y') });
    }
  }
  return points;
}

function isInside({ x, y }: Point, shape: Point[]): boolean {
  let inside = false;
  shape.forEach((a, index) => {
    const b = shape[(index + 1) % shape.length];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  });
  return inside;
}

describe('body map plates', () => {
  it('only names muscles the server credits', () => {
    for (const [key] of allRegions) expect(CANONICAL, `${key} is not a canonical muscle`).toContain(key);
  });

  it('covers every canonical muscle across the two views', () => {
    const drawn = new Set(allRegions.map(([key]) => key));
    expect(CANONICAL.filter(muscle => !drawn.has(muscle))).toEqual([]);
  });

  it('keeps every coordinate inside the view box', () => {
    for (const path of [SILHOUETTE, FIGURES.front.plates, FIGURES.back.plates, FRONT_FIBRES, BACK_FIBRES]) {
      for (const { x, y } of coordinates(path)) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(viewWidth);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(viewHeight);
      }
    }
  });

  it('closes every plate', () => {
    for (const [key, path] of allRegions) {
      expect(subpaths(path).length, `${key} has no plate`).toBeGreaterThan(0);
      for (const plate of subpaths(path)) expect(plate.endsWith('Z'), `${key} leaves a plate open`).toBe(true);
    }
  });

  /// Plates are written for one half and reflected, so each muscle is a left/right pair and the two
  /// halves are reflections of each other, traced the other way round.
  it('draws every muscle as mirrored left and right plates', () => {
    for (const [key, path] of allRegions) {
      const plates = subpaths(path);
      expect(plates.length % 2, `${key} is not a left/right pair`).toBe(0);
      for (let index = 0; index < plates.length; index += 2) {
        const left = polygon(plates[index]);
        const right = polygon(plates[index + 1]);
        for (const { x } of left) expect(x, `${key} crosses the centre`).toBeLessThan(centre);
        for (const point of left) {
          const nearest = Math.min(...right.map(other => Math.hypot(other.x - (viewWidth - point.x), other.y - point.y)));
          expect(nearest, `${key} halves differ`).toBeLessThan(0.3);
        }
      }
    }
  });

  /// The skin between two plates is the only line that separates them: an overlap would merge two
  /// muscles into one shape, and a plate past the outline would hang in the air.
  it.each(['front', 'back'] as const)('keeps every %s plate on the body and off its neighbours', side => {
    const { parts, regions } = FIGURES[side];
    const body = subpaths(SILHOUETTE).map(polygon);
    const plates = [['a neutral plate', parts] as const, ...Object.entries(regions)]
      .flatMap(([name, path]) => subpaths(path).map(plate => ({ name, shape: polygon(plate) })));
    for (const plate of plates) {
      for (const point of plate.shape) {
        expect(body.some(outline => isInside(point, outline)), `${plate.name} leaves the body at ${point.x}, ${point.y}`).toBe(true);
        const covered = plates.find(other => other !== plate && isInside(point, other.shape));
        expect(covered?.name, `${plate.name} runs into it at ${point.x}, ${point.y}`).toBeUndefined();
      }
    }
  });

  /// The two views share one body, so the same head and hands show from either side.
  it('shares the head and hands between the views', () => {
    for (const parts of [FRONT_PARTS, BACK_PARTS]) {
      expect(parts).toContain(SKULL);
      expect(parts).toContain(HAND);
    }
  });

  it('draws the body at rest from every plate of its view', () => {
    for (const { parts, regions, plates } of Object.values(FIGURES)) {
      expect(subpaths(plates)).toEqual([parts, ...Object.values(regions)].flatMap(subpaths));
    }
  });
});
