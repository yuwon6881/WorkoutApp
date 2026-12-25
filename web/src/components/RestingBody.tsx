import type { BodySide } from '../lib/muscleFocus';
import { FIGURES, SILHOUETTE } from './bodyMapPaths';
import './MuscleThumb.css';

/// The body with nothing trained: its skin and, as one shape, every plate. A small figure draws this and
/// then only the muscles it is about, so a long list of thumbnails stays light.
export function RestingBody({ side }: { side: BodySide }) {
  return <>
    <path className="muscle-thumb-silhouette" d={SILHOUETTE} />
    <path className="muscle-thumb-part" d={FIGURES[side].plates} />
  </>;
}
