/**
 * The direction each larger muscle's fibres run, as fine lines over the plates. Only the full-size
 * map draws them (BodyMap.tsx): on a thumbnail they would be noise.
 */
import { CENTRE_X, round, type EdgePoint } from './bodyMapSilhouette';

/// Open lines on both halves, each bending through its middle point.
function fibres(...lines: (readonly [EdgePoint, EdgePoint, EdgePoint])[]): string {
  return lines.flatMap(line => ([-1, 1] as const).map(side => {
    const [from, middle, to] = line.map(([offset, y]) => ({ x: CENTRE_X + side * offset, y }));
    const bend = { x: 2 * middle.x - (from.x + to.x) / 2, y: 2 * middle.y - (from.y + to.y) / 2 };
    return `M${from.x} ${from.y} Q${round(bend.x)} ${round(bend.y)} ${to.x} ${to.y}`;
  })).join(' ');
}

export const FRONT_FIBRES = fibres(
  // Chest and delts.
  [[6.5, 184], [38, 184], [76.5, 200]], [[7, 218], [40.5, 222], [88.5, 239]], [[7, 234], [41, 238], [91, 250]], [[9, 250], [41, 256], [83.5, 262]],
  [[94.5, 171], [106, 201], [105, 243.5]], [[126, 186], [130.5, 219], [121, 254]],
  // Quads, biceps and oblique.
  [[48, 446], [47, 520], [43, 596]], [[73, 500], [70, 552], [57, 612]], [[24, 566], [24, 596], [31, 616]], [[117, 284], [122.5, 308], [121, 332]],
  [[57, 344], [53, 366], [54, 388]]
);

export const BACK_FIBRES = fibres(
  // Traps, upper then lower.
  [[8, 136], [23.5, 152], [73.5, 162.5]], [[6.5, 160], [33.5, 168], [69, 167]], [[6.5, 204], [31.5, 200], [60.5, 189]], [[7, 236], [25, 226], [49.5, 210.5]], [[6.5, 272], [18, 254], [36, 232]],
  // Infraspinatus, lat and erectors.
  [[67.5, 200.5], [77, 223], [90.5, 237]], [[40.5, 268], [41.5, 310], [42, 364]], [[62.5, 274], [58, 316], [48, 356]], [[80.5, 276], [74.5, 306], [62, 336]], [[9.5, 330], [13, 366], [16, 396]],
  // Glutes, hamstrings and calves.
  [[8, 430], [34, 446], [66, 474]], [[8, 458], [30, 472], [56, 494]], [[62, 516], [59, 566], [52, 624]], [[31, 518], [30, 566], [28, 624]],
  [[52, 664], [51, 700], [46, 738]], [[25, 668], [23, 704], [25, 748]],
  // Triceps and rear delt.
  [[134.5, 270], [133.5, 298], [135, 324]], [[99.5, 179.5], [109.5, 208], [110.5, 243.5]]
);
