import { memo, useId } from 'react';
import { focusViewBox, formatViewBox, MUSCLE_SIDE, parseViewBox } from '../lib/muscleFocus';
import { BODY_MAP_VIEW_BOX, FIGURES } from './bodyMapPaths';
import { RestingBody } from './RestingBody';
import './MuscleThumb.css';
import './MuscleFill.css';

const FRAME = parseViewBox(BODY_MAP_VIEW_BOX);

/**
 * The body map cropped onto one muscle that fills from its lower edge as sets are logged, so the
 * picture of an exercise is also its progress. Decorative: the caller states the count in text.
 * With no muscle known it draws the whole figure and nothing fills.
 */
export const MuscleFill = memo(function MuscleFill({ muscle, progress, aspect = 1, className }: {
  muscle: string | null;
  /** The share of working sets logged, 0 to 1. */
  progress: number;
  /** Width / height of the box it is drawn into. */
  aspect?: number;
  className?: string;
}) {
  const clip = useId();
  const side = (muscle && MUSCLE_SIDE[muscle]) || 'front';
  const focus = muscle ? FIGURES[side].regions[muscle] : undefined;
  const viewBox = muscle && focus
    ? formatViewBox(focusViewBox(muscle, focus, aspect, FRAME, { centered: true }))
    : BODY_MAP_VIEW_BOX;
  const share = Math.min(1, Math.max(0, progress));
  return (
    <svg className={`muscle-thumb muscle-fill ${className ?? ''}`.trim()} viewBox={viewBox} aria-hidden="true" focusable="false">
      <RestingBody side={side} />
      {focus && <>
        <path className="muscle-fill-base" d={focus} />
        <clipPath id={clip} clipPathUnits="objectBoundingBox">
          <rect className="muscle-fill-level" x="-0.1" y="0" width="1.2" height="1.1" style={{ transform: `translateY(${1 - share}px)` }} />
        </clipPath>
        <path className="muscle-fill-value" d={focus} clipPath={`url(#${clip})`} />
      </>}
    </svg>
  );
});
