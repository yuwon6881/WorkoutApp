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

const HEAD: Outline = [[0, 18], [15.8, 21], [28.4, 33], [33.5, 54], [32.5, 75], [28, 94], [20, 109], [9, 117.5], [0, 119]];
const EAR: Outline = [[31, 60], [36.5, 58.5], [38, 67], [36, 78], [31, 81]];

/// From the neck down the flank, the outside of the leg, round the foot and back up the inside.
const TRUNK_AND_LEG: Outline = [
  [0, 100, 'c'], [23, 100, 'c'], [24, 125], [30, 138], [48, 147.5], [76, 156], [104, 166], [104, 200], [97, 228],
  [91, 256], [79.5, 290], [65.5, 322], [56.8, 344], [54.6, 361], [58, 382], [64.5, 406], [70.8, 436], [75.2, 468], [77, 500],
  [75, 540], [69, 582], [60, 618], [54, 640], [53.5, 656], [57.5, 678], [61, 704], [59, 734], [51.5, 770], [42.5, 800],
  [37.5, 820], [39.5, 836], [47.5, 852], [48.5, 861], [41, 867], [25, 867.5], [15.5, 862], [14.5, 846], [17, 826],
  [18, 806], [15.5, 770], [11.5, 736], [10, 706], [13, 680], [16.5, 658], [15, 636], [11, 604], [6.5, 560], [3.5, 510],
  [1.5, 466], [0, 448, 'c']
];

/// From the shoulder down the outside of the arm, round the hand and back up to the armpit.
const ARM: Outline = [
  [86, 159, 'c'], [107, 164], [123.5, 174.8], [134, 192.5], [137.2, 215], [134.4, 240], [136.6, 262], [142.6, 288], [145.6, 312],
  [146.2, 334], [154.2, 360], [160.2, 384], [163.2, 409], [164.8, 434], [166, 451], [172.5, 466], [178.5, 486], [180.6, 505],
  [178, 521], [168.5, 533], [158, 528.5], [153.5, 507], [149.5, 508.5], [143, 502], [144, 480], [147.5, 463], [148.8, 452],
  [143.5, 434], [135.5, 409], [127, 385], [122.6, 365], [120, 345], [115, 323], [108, 298], [103.6, 272], [100, 250], [92, 226]
];

/// The whole body's outline, shared by both views and drawn under their plates.
export const SILHOUETTE = `${whole(HEAD)} ${pair(EAR, TRUNK_AND_LEG, ARM)}`;
