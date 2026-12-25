import type { BodySide } from '../lib/muscleFocus';
import { FIGURES } from './bodyMapPaths';

/// The body map's own plates in one quiet tone, drawn over its outline while the sets are read. The
/// second copy is the light that breathes over every loading block.
export function BodyMapPlatesSkeleton({ side }: { side: BodySide }) {
  return <>
    <path className="view-skeleton-plates" d={FIGURES[side].plates} />
    <path className="view-skeleton-plates is-lit" d={FIGURES[side].plates} />
  </>;
}
