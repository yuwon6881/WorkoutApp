import { focusViewBox, formatViewBox, MUSCLE_SIDE, parseViewBox, type BodySide } from '../lib/muscleFocus';
import { BODY_MAP_VIEW_BOX, FIGURES } from './bodyMapPaths';
import { RestingBody } from './RestingBody';
import './MuscleThumb.css';

const FRAME = parseViewBox(BODY_MAP_VIEW_BOX);
const SIDES: BodySide[] = ['front', 'back'];
const symbolId = (muscle: string | null) => `muscle-thumb-${(muscle ?? 'body').toLowerCase()}`;
const bodyId = (side: BodySide) => `muscle-thumb-resting-${side}`;

function ThumbSymbol({ muscle }: { muscle: string | null }) {
  const side = muscle ? MUSCLE_SIDE[muscle] : 'front';
  const focus = muscle ? FIGURES[side].regions[muscle] : undefined;
  const viewBox = muscle && focus
    ? formatViewBox(focusViewBox(muscle, focus, 1, FRAME, { centered: true }))
    : BODY_MAP_VIEW_BOX;
  return (
    <symbol id={symbolId(muscle)} viewBox={viewBox}>
      <use href={`#${bodyId(side)}`} />
      {focus && <path className="muscle-thumb-region is-highlighted" d={focus} />}
    </symbol>
  );
}

/**
 * The resting body once per side and one square crop per muscle over it. A long list (the exercise
 * library) then shows each card's muscle with a single <use> instead of repeating the body's paths on
 * every card.
 */
export function MuscleThumbSprite() {
  return (
    <svg className="muscle-thumb-sprite" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>{SIDES.map(side => <g key={side} id={bodyId(side)}><RestingBody side={side} /></g>)}</defs>
      <ThumbSymbol muscle={null} />
      {Object.keys(MUSCLE_SIDE).map(muscle => <ThumbSymbol key={muscle} muscle={muscle} />)}
    </svg>
  );
}

/** A square thumbnail from the sprite; null draws the whole figure with nothing highlighted. Decorative. */
export function MuscleThumbUse({ muscle, className }: { muscle: string | null; className?: string }) {
  return (
    <svg className={`muscle-thumb ${className ?? ''}`.trim()} aria-hidden="true" focusable="false">
      <use href={`#${symbolId(muscle)}`} />
    </svg>
  );
}
