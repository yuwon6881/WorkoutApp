import type { CSSProperties } from 'react';
import { figureViewBox, formatViewBox, MUSCLE_SIDE, parseViewBox, type BodySide } from '../lib/muscleFocus';
import { BODY_MAP_VIEW_BOX, FIGURES } from './bodyMapPaths';
import { RestingBody } from './RestingBody';
import './MuscleThumb.css';
import './WorkoutFigure.css';

const FRAME = parseViewBox(BODY_MAP_VIEW_BOX);

const sideSets = (muscles: { muscle: string; sets: number }[], side: BodySide) =>
  muscles.reduce((total, entry) => (MUSCLE_SIDE[entry.muscle] ?? 'front') === side ? total + entry.sets : total, 0);

/**
 * The muscles one workout trains, drawn on the body map: the side it trains most comes first, and
 * the other joins it where there is room (WorkoutFigure.css). Both share one crop, so the pair
 * lines up. Decorative: the caller names the muscles in text.
 */
export function WorkoutFigure({ muscles }: { muscles: { muscle: string; sets: number }[] }) {
  if (muscles.length === 0) return null;
  const most = Math.max(...muscles.map(entry => entry.sets), 1);
  const share = new Map(muscles.map(entry => [entry.muscle, entry.sets / most]));
  const sides: BodySide[] = sideSets(muscles, 'back') > sideSets(muscles, 'front') ? ['back', 'front'] : ['front', 'back'];
  const names = muscles.map(entry => entry.muscle);
  const viewBox = formatViewBox(figureViewBox(names.flatMap(name => {
    const path = FIGURES[MUSCLE_SIDE[name] ?? 'front'].regions[name];
    return path ? [path] : [];
  }), 0.8, FRAME));

  return (
    <div className="workout-figure" aria-hidden="true">
      {sides.map(side => (
        <svg key={side} className="muscle-thumb" viewBox={viewBox} focusable="false">
          <RestingBody side={side} />
          {Object.entries(FIGURES[side].regions).map(([name, path]) => {
            const depth = share.get(name);
            return depth === undefined ? null : <path key={name} d={path} className="muscle-thumb-region is-highlighted"
              style={{ '--muscle-shade': `${Math.round(40 + 60 * depth)}%` } as CSSProperties} />;
          })}
        </svg>
      ))}
    </div>
  );
}
