import type { CSSProperties } from 'react';
import { focusViewBox, formatViewBox, MUSCLE_SIDE, parseViewBox } from '../lib/muscleFocus';
import { BODY_MAP_VIEW_BOX, FIGURES } from './bodyMapPaths';
import { RestingBody } from './RestingBody';
import './MuscleThumb.css';

const FRAME = parseViewBox(BODY_MAP_VIEW_BOX);

/// One accent hue at a depth proportional to the muscle's share of the busiest muscle.
const shadeStyle = (shade: number) => ({ '--muscle-shade': `${Math.round(35 + 60 * shade)}%` } as CSSProperties);

/**
 * The body map cropped onto one muscle, drawn on the side where it reads best. Decorative: the
 * caller names the muscle and its sets in text beside it.
 */
export function MuscleThumb({ muscle, shade, aspect, className }: {
  muscle: string;
  /** 0 (lightest) to 1 (the busiest muscle). */
  shade: number;
  /** Width / height of the box the thumbnail is drawn into. */
  aspect: number;
  className?: string;
}) {
  const side = MUSCLE_SIDE[muscle] ?? 'front';
  const focus = FIGURES[side].regions[muscle];
  const viewBox = focus ? formatViewBox(focusViewBox(muscle, focus, aspect, FRAME, { centered: true })) : BODY_MAP_VIEW_BOX;
  return (
    <svg className={`muscle-thumb ${className ?? ''}`.trim()} viewBox={viewBox} aria-hidden="true" focusable="false">
      <RestingBody side={side} />
      {focus && <path className="muscle-thumb-region is-highlighted" style={shadeStyle(shade)} d={focus} />}
    </svg>
  );
}
