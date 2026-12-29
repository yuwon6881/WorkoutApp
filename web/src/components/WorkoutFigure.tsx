import type { CSSProperties } from 'react';
import { muscleDepth } from '../lib/dayOverview';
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
 * lines up. Decorative: the caller names the muscles in text, and where one can be chosen, a tap on
 * the figure is a shortcut to the caller's own control.
 */
export function WorkoutFigure({ muscles, whole = false, selected = null, onSelect }: {
  muscles: { muscle: string; sets: number }[];
  /** The body from head to foot, instead of the part the workout trains. */
  whole?: boolean;
  /** This muscle alone stays lit; the others step back. */
  selected?: string | null;
  onSelect?: (muscle: string) => void;
}) {
  if (muscles.length === 0) return null;
  const most = Math.max(...muscles.map(entry => entry.sets), 1);
  const trained = new Map(muscles.map(entry => [entry.muscle, entry.sets]));
  const sides: BodySide[] = sideSets(muscles, 'back') > sideSets(muscles, 'front') ? ['back', 'front'] : ['front', 'back'];
  const names = muscles.map(entry => entry.muscle);
  // Busiest first, so a figure that fills in can light its muscles in the order the list names them.
  const rank = new Map([...muscles].sort((left, right) => right.sets - left.sets).map((entry, index) => [entry.muscle, index]));
  const viewBox = whole ? BODY_MAP_VIEW_BOX : formatViewBox(figureViewBox(names.flatMap(name => {
    const path = FIGURES[MUSCLE_SIDE[name] ?? 'front'].regions[name];
    return path ? [path] : [];
  }), 0.8, FRAME));
  const depthOf = (name: string, sets: number) => selected ? (name === selected ? 100 : 14) : muscleDepth(sets, most);

  return (
    <div className={`workout-figure ${onSelect ? 'is-pressable' : ''}`.trim()} aria-hidden="true">
      {sides.map(side => (
        <svg key={side} className="muscle-thumb" viewBox={viewBox} focusable="false">
          <RestingBody side={side} />
          {Object.entries(FIGURES[side].regions).map(([name, path]) => {
            const sets = trained.get(name);
            return sets === undefined ? null : <path key={name} d={path} className="muscle-thumb-region is-highlighted"
              onClick={onSelect && (() => onSelect(name))}
              style={{ '--muscle-shade': `${depthOf(name, sets)}%`, '--rank': rank.get(name) } as CSSProperties} />;
          })}
        </svg>
      ))}
    </div>
  );
}
