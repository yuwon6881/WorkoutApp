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
  [[6, 184], [34, 184], [68, 206]], [[6, 218], [36, 222], [78, 240]], [[6, 234], [36, 238], [80, 250]], [[8, 250], [36, 256], [74, 262]],
  [[84, 178], [93, 206], [92, 244]], [[110, 192], [113, 222], [106, 254]],
  // Quads, biceps and oblique.
  [[48, 446], [47, 520], [43, 596]], [[73, 500], [70, 552], [57, 612]], [[24, 566], [24, 596], [31, 616]], [[104, 284], [109, 308], [108, 332]],
  [[56, 344], [53, 366], [54, 388]]
);

export const BACK_FIBRES = fibres(
  // Traps, upper then lower.
  [[8, 136], [22, 152], [66, 170]], [[6, 160], [30, 168], [62, 174]], [[6, 204], [28, 200], [54, 194]], [[6, 236], [22, 226], [44, 212]], [[6, 272], [16, 254], [32, 232]],
  // Infraspinatus, lat and erectors.
  [[60, 206], [68, 226], [80, 238]], [[36, 268], [38, 310], [42, 364]], [[56, 274], [54, 316], [48, 356]], [[72, 276], [68, 306], [60, 336]], [[9, 330], [13, 366], [16, 396]],
  // Glutes, hamstrings and calves.
  [[8, 430], [34, 446], [66, 474]], [[8, 458], [30, 472], [56, 494]], [[62, 516], [59, 566], [52, 624]], [[31, 518], [30, 566], [28, 624]],
  [[52, 664], [51, 700], [46, 738]], [[25, 668], [23, 704], [25, 748]],
  // Triceps and rear delt.
  [[118, 270], [119, 298], [121, 324]], [[88, 186], [96, 212], [97, 244]]
);
