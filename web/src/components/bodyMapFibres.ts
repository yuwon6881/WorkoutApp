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
  [[6.5, 182], [36, 180.5], [73, 196]], [[7, 213], [39, 213.5], [81, 222]], [[7, 228], [39, 230], [80, 233.5]],
  [[88, 173], [104, 199], [109, 239]], [[121, 183.5], [127.5, 213], [120.5, 247]],
  // Quads, biceps and oblique.
  [[45.5, 424], [47.5, 510], [44, 592]], [[70.8, 488], [68, 545], [56, 610]], [[23.5, 562], [24, 593], [30, 616]], [[114, 270], [122, 296], [123, 324]],
  [[63, 306], [49, 343], [47.5, 376]]
);

export const BACK_FIBRES = fibres(
  // Traps, upper then lower.
  [[7, 134], [24, 150], [73, 163]], [[6, 160], [32, 167], [62, 166.5]], [[6, 199], [30, 195], [57, 184.5]], [[6, 230], [24, 221], [47, 205]], [[6, 264], [17, 247], [34, 226]],
  // Infraspinatus, lat and erectors.
  [[67, 197], [75, 217], [89, 228]], [[39, 262], [36, 304], [37.5, 348]], [[58.5, 263], [55.5, 300], [45.5, 334]], [[77.5, 266], [70, 292], [57.5, 315]], [[8, 326], [11, 356], [14, 382]],
  // Glutes, hamstrings and calves.
  [[7, 418], [32, 433], [61, 461]], [[7, 447], [29, 460], [52, 483]], [[61, 508], [58.5, 558], [51.5, 618]], [[30, 511], [29.5, 560], [27, 618]],
  [[49.5, 660], [49, 694], [44.5, 732]], [[25, 665], [22.5, 702], [25, 742]],
  // Triceps and rear delt.
  [[129, 258], [131.5, 290], [134.5, 322]], [[97, 177.5], [107, 204], [108.5, 236]]
);
