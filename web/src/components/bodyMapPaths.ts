/**
 * SVG plates for the muscle-coverage body map: one body silhouette under front and back views, each
 * a set of neutral body plates and one entry per canonical muscle. Every drawing of the body in the
 * app comes from here: the Muscles map, the thumbnails, the workout figure and their placeholders.
 */
import type { BodySide } from '../lib/muscleFocus';
import { BACK_PARTS, BACK_REGIONS } from './bodyMapBackPaths';
import { FRONT_PARTS, FRONT_REGIONS } from './bodyMapFrontPaths';

export { BODY_MAP_VIEW_BOX, SILHOUETTE } from './bodyMapSilhouette';

type Figure = {
  /** The plates that are body but no credited muscle. */
  parts: string;
  regions: Record<string, string>;
  /** Every plate of the view as one shape, for a body at rest. */
  plates: string;
};

const figure = (parts: string, regions: Record<string, string>): Figure =>
  ({ parts, regions, plates: [parts, ...Object.values(regions)].join(' ') });

export const FIGURES: Record<BodySide, Figure> = {
  front: figure(FRONT_PARTS, FRONT_REGIONS),
  back: figure(BACK_PARTS, BACK_REGIONS)
};
