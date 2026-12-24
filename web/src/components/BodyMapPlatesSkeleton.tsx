import { BACK_PARTS, BACK_REGIONS, FRONT_PARTS, FRONT_REGIONS } from './bodyMapPaths';

export type BodySide = 'Front' | 'Back';

const PLATES: Record<BodySide, string> = {
  Front: [FRONT_PARTS, ...Object.values(FRONT_REGIONS)].join(' '),
  Back: [BACK_PARTS, ...Object.values(BACK_REGIONS)].join(' ')
};

/// The body map's own plates in one quiet tone, drawn over its outline while the sets are read. The
/// second copy is the light that breathes over every loading block.
export function BodyMapPlatesSkeleton({ side }: { side: BodySide }) {
  return <>
    <path className="view-skeleton-plates" d={PLATES[side]} />
    <path className="view-skeleton-plates is-lit" d={PLATES[side]} />
  </>;
}
