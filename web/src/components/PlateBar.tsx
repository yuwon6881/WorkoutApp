import type { Unit } from '../types';
import { plateHeight, type PlateCount } from '../lib/plateMath';

/// Colour names a plate size, as gym plates do; read from the app's data tones so both themes hold.
const TONES = ['accent', 'blue', 'amber', 'green', 'teal'] as const;

export function plateTone(plate: number, plates: readonly number[]): string | undefined {
  const index = [...plates].sort((a, b) => b - a).indexOf(plate);
  return index >= 0 && index < TONES.length ? TONES[index] : undefined;
}

function thickness(plate: number, unit: Unit): number {
  const heaviest = unit === 'lb' ? 45 : 25;
  return Math.round(6 + 12 * Math.min(1, plate / heaviest));
}

/// The loaded bar, drawn the way it looks from the side: plates stacked out from the collars,
/// heaviest innermost, each side the same. Purely a picture; the plate list beside it says it in words.
export function PlateBar({ perSide, unit, setPlates }: { perSide: PlateCount[]; unit: Unit; setPlates: readonly number[] }) {
  const stack = perSide.flatMap(({ plate, count }) => Array.from({ length: count }, (_, index) => ({ plate, key: `${plate}-${index}` })));
  const side = (mirrored: boolean) => (
    <span className={`plate-bar-side ${mirrored ? 'is-left' : 'is-right'}`}>
      {stack.map(({ plate, key }) => (
        <i
          key={key}
          className="plate-bar-plate"
          data-tone={plateTone(plate, setPlates)}
          style={{ height: `${plateHeight(plate, unit) * 100}%`, width: thickness(plate, unit) }}
        />
      ))}
    </span>
  );
  return (
    <div className="plate-bar" aria-hidden="true">
      <span className="plate-bar-sleeve is-left" />
      {side(true)}
      <span className="plate-bar-collar" />
      <span className="plate-bar-shaft" />
      <span className="plate-bar-collar" />
      {side(false)}
      <span className="plate-bar-sleeve is-right" />
    </div>
  );
}
