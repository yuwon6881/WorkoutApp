import { useId } from 'react';
import { focusViewBox, formatViewBox, MUSCLE_SIDE, parseViewBox } from '../lib/muscleFocus';
import { BACK_PARTS, BACK_REGIONS, BODY_MAP_VIEW_BOX, FRONT_PARTS, FRONT_REGIONS, SILHOUETTE } from './bodyMapPaths';
import './MuscleThumb.css';
import './MuscleFill.css';

const FRAME = parseViewBox(BODY_MAP_VIEW_BOX);

/**
 * The body map cropped onto one muscle that fills from its lower edge as sets are logged, so the
 * picture of an exercise is also its progress. Decorative: the caller states the count in text.
 * With no muscle known it draws the whole figure and nothing fills.
 */
export function MuscleFill({ muscle, progress, aspect = 1, className }: {
  muscle: string | null;
  /** The share of working sets logged, 0 to 1. */
  progress: number;
  /** Width / height of the box it is drawn into. */
  aspect?: number;
  className?: string;
}) {
  const clip = useId();
  const front = !muscle || MUSCLE_SIDE[muscle] === 'front';
  const regions = front ? FRONT_REGIONS : BACK_REGIONS;
  const focus = muscle ? regions[muscle] : undefined;
  const viewBox = muscle && focus
    ? formatViewBox(focusViewBox(muscle, focus, aspect, FRAME, { centered: true }))
    : BODY_MAP_VIEW_BOX;
  const share = Math.min(1, Math.max(0, progress));
  return (
    <svg className={`muscle-thumb muscle-fill ${className ?? ''}`.trim()} viewBox={viewBox} aria-hidden="true" focusable="false">
      <path className="muscle-thumb-silhouette" d={SILHOUETTE} />
      <path className="muscle-thumb-part" d={front ? FRONT_PARTS : BACK_PARTS} />
      {Object.entries(regions).map(([name, path]) => name === muscle ? null : <path key={name} className="muscle-thumb-region" d={path} />)}
      {focus && <>
        <path className="muscle-fill-base" d={focus} />
        <clipPath id={clip} clipPathUnits="objectBoundingBox">
          <rect className="muscle-fill-level" x="-0.1" y="0" width="1.2" height="1.1" style={{ transform: `translateY(${1 - share}px)` }} />
        </clipPath>
        <path className="muscle-fill-value" d={focus} clipPath={`url(#${clip})`} />
      </>}
    </svg>
  );
}
