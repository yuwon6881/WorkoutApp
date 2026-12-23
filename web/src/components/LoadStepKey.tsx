import { Minus, Plus } from 'lucide-react';
import { Button } from './ui/Button';
import { useHoldRepeat } from './ui/useHoldRepeat';
import { haptic } from '../lib/platform';
import { formatTypedNumber } from '../lib/numberInput';
import { loadStepName, type LoadEntry } from '../lib/resistanceVariant';
import type { LoadDirection, LoadStepper } from '../lib/loadStepper';

export const LOAD_DECIMALS = 3;

/// One − or + for a load, on the keypad sheet and beside the field with a mouse. It names the weight
/// it lands on rather than the size of the step, so a list, an uneven load and a plain step all read
/// the same way; it keeps stepping while held and goes quiet at either end.
export function LoadStepKey({ direction, from, next, unit, entry, owner, onStep, className, showTarget = false }: {
  direction: LoadDirection;
  /** The weight shown now, in the shown unit. */
  from: number | null;
  next: LoadStepper['next'];
  unit: string;
  entry: LoadEntry;
  /** Said before the action where several rows each have their own keys ("Squat set 1"). */
  owner?: string;
  onStep: (to: number | null, direction: LoadDirection) => void;
  className: string;
  /** Writes the weight under the sign. */
  showTarget?: boolean;
}) {
  const target = next(from, direction);
  const moves = target !== from;
  const hold = useHoldRepeat(() => {
    if (!moves) return false;
    haptic('tick');
    onStep(target, direction);
    return true;
  });
  const Sign = direction === 1 ? Plus : Minus;
  const shown = formatTypedNumber(target, LOAD_DECIMALS);
  const action = loadStepName(entry, direction);
  const name = !moves ? action : target === null ? 'Clear the weight' : `${action}: ${shown} ${unit}`;
  return (
    <Button variant={showTarget ? 'secondary' : 'tertiary'} className={className} disabled={!moves} aria-label={owner ? `${owner}. ${name}` : name} {...hold}>
      <Sign size={showTarget ? 20 : 16} aria-hidden="true" />
      {showTarget && <span>{moves ? shown || '—' : ' '}</span>}
    </Button>
  );
}
