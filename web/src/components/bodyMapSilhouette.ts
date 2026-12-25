/// The body map's frame and outline, apart from its plates: small enough for a page placeholder to draw
/// before the map's own code has arrived.
export const BODY_MAP_VIEW_BOX = '0 0 400 900';

export const CENTRE_X = 200;

/**
 * One point on an edge: how far it lies from the body's centre line, its height, and 'c' where the
 * edge turns a corner instead of curving through. Everything is written once, for one half of the
 * body, so the two halves cannot drift apart.
 */
export type EdgePoint = readonly [offset: number, y: number, corner?: 'c'];
export type Outline = readonly EdgePoint[];

type Vector = { x: number; y: number };

export const round = (value: number) => Math.round(value * 10) / 10;

function direction(from: Vector, to: Vector): Vector {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

/// A closed curve through every point, as absolute commands with plain "x y" pairs. It runs through a
/// point along the line between that point's neighbours, and straight at the next point from a corner.
function closedCurve(outline: Outline, side: -1 | 1): string {
  const points = outline.map(([offset, y, corner]) => ({ x: CENTRE_X + side * offset, y, isCorner: corner === 'c' }));
  const at = (index: number) => points[(index + points.length) % points.length];
  const segments = points.map((from, index) => {
    const to = at(index + 1);
    const reach = Math.hypot(to.x - from.x, to.y - from.y) / 3;
    const leaving = direction(from.isCorner ? from : at(index - 1), to);
    const arriving = direction(from, to.isCorner ? to : at(index + 2));
    return `C${round(from.x + leaving.x * reach)} ${round(from.y + leaving.y * reach)}`
      + ` ${round(to.x - arriving.x * reach)} ${round(to.y - arriving.y * reach)} ${round(to.x)} ${round(to.y)}`;
  });
  return `M${round(points[0].x)} ${round(points[0].y)} ${segments.join(' ')} Z`;
}

/// Each outline on the left half with its reflection on the right. The reflection runs backwards, so
/// both halves wind the same way and never cut holes where they overlap.
export function pair(...outlines: Outline[]): string {
  return outlines.flatMap(outline => [closedCurve(outline, -1), closedCurve([...outline].reverse(), 1)]).join(' ');
}

/// One shape across the centre line, from its half: the first and last points lie on the line.
export function whole(outline: Outline): string {
  const reflected = outline.slice(1, -1).map(([offset, y, corner]): EdgePoint => [-offset, y, corner]).reverse();
  return closedCurve([...outline, ...reflected], -1);
}

const HEAD: Outline = [[0, 18], [19, 22.5], [32.5, 37], [37.5, 58], [36, 80], [31, 100], [18, 119], [0, 126]];
const EAR: Outline = [[35, 62], [40.5, 60.5], [42, 69], [39.5, 81], [35, 85]];

/// From the neck down the flank, the outside of the leg, round the foot and back up the inside.
const TRUNK_AND_LEG: Outline = [
  [0, 106, 'c'], [27.5, 104, 'c'], [30, 128], [38, 142.5], [62, 151], [94, 159.5], [111.5, 172], [107.5, 210], [98, 245.5],
  [94.5, 270], [85.5, 302], [71.5, 336], [62.5, 364], [65, 392], [73, 424], [78, 456], [80, 492], [77, 540], [69, 590],
  [59, 626], [55.5, 646], [60, 672], [64.5, 700], [61, 736], [51, 778], [41.5, 810], [40, 824], [46, 842],
  [53, 857], [48, 867], [26, 868], [14, 861], [14, 840], [17, 818], [17, 794], [12.5, 752], [8, 712], [10, 684],
  [15.5, 656], [14, 630], [8.5, 588], [4, 540], [1.5, 496], [0, 464, 'c']
];

/// From the shoulder down the outside of the arm, round the hand and back up to the armpit.
const ARM: Outline = [
  [89, 159, 'c'], [114, 164], [133, 177.5], [144.5, 202], [146.5, 228], [145, 254], [147.5, 284], [151, 318],
  [156, 346], [164.5, 370], [169.5, 398], [169.5, 428], [169.5, 452], [176.5, 470], [183, 492], [184, 516], [178.5, 534],
  [167.5, 541], [157.5, 536], [151.5, 512], [146.5, 516], [140.5, 508], [142.5, 484], [145.5, 466], [144.5, 450], [137, 424],
  [126, 398], [118, 372], [113.5, 348], [109, 322], [102.5, 296], [97, 272], [90.5, 243.5], [83.5, 209]
];

/// The whole body's outline, shared by both views and drawn under their plates.
export const SILHOUETTE = `${whole(HEAD)} ${pair(EAR, TRUNK_AND_LEG, ARM)}`;
