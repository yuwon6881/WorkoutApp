import { useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { Unit } from '../types';
import { displayLoadSetting, loadSettingToKg } from '../lib/exerciseLoads';
import { parseTypedNumber } from '../lib/numberInput';
import { MAX_LISTED_WEIGHTS } from '../lib/weightRange';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { WeightRangeFill } from './WeightRangeFill';

// A weight converted between units can sit a rounding step away from the same weight typed again.
const sameWeight = (a: number, b: number) => Math.abs(a - b) <= 0.00051;

/// The weights a rack or stack has, as a list that is read at a glance: each one is there to see and
/// goes with a tap. New ones are typed one at a time or filled in as a range.
export function AvailableWeightPicker({ unit, weightsKg, busy, onChange }: {
  unit: Unit; weightsKg: number[]; busy: boolean; onChange: (weightsKg: number[]) => void;
}) {
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  /// Adds typed weights to the list, leaving out any it already holds. Says why when it cannot.
  function add(values: number[]): string | undefined {
    const next = [...weightsKg];
    for (const value of values) {
      const kg = loadSettingToKg(value, unit);
      if (!Number.isFinite(value) || value < 0 || kg > 1000 + 1e-9) return 'Enter a weight between 0 and 1,000 kg (2,200 lb).';
      if (!next.some(weight => sameWeight(weight, kg))) next.push(kg);
    }
    if (next.length > MAX_LISTED_WEIGHTS) return `A list can hold ${MAX_LISTED_WEIGHTS} weights.`;
    if (next.length > weightsKg.length) onChange(next.sort((a, b) => a - b));
    return undefined;
  }

  function addTyped() {
    const refused = add([parseTypedNumber(typed, { decimals: 3 })?.value ?? NaN]);
    setError(refused ?? '');
    if (!refused) setTyped('');
    input.current?.focus();
  }

  return <div className="load-weights">
    <div className="load-weight-heading">
      <span>{weightsKg.length < 2 ? 'Add at least two weights' : `${weightsKg.length} weights`}</span>
      {weightsKg.length > 0 && <Button variant="tertiary" disabled={busy} aria-label="Clear available weights" onClick={() => onChange([])}>Clear</Button>}
    </div>
    {weightsKg.length > 0 && <ul className="load-weight-list" aria-label={`Available weights (${unit})`}>
      {weightsKg.map(kg => {
        const label = displayLoadSetting(kg, unit);
        return <li key={kg}>
          <Button presentation="plain" className="load-weight-chip" disabled={busy} aria-label={`Remove ${label} ${unit}`}
            onClick={() => onChange(weightsKg.filter(weight => weight !== kg))}>
            {label}<X size={14} aria-hidden="true" />
          </Button>
        </li>;
      })}
    </ul>}
    <div className="load-weight-add">
      <Field ref={input} name="available-weight" label={`Add a weight (${unit})`} type="text" inputMode="decimal" enterKeyHint="done" autoComplete="off"
        value={typed} error={error} disabled={busy} onChange={event => { setTyped(event.target.value); setError(''); }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); addTyped(); } }} />
      <Button variant="secondary" disabled={busy || !typed.trim()} onClick={addTyped}><Plus size={16} aria-hidden="true" />Add</Button>
    </div>
    <WeightRangeFill unit={unit} busy={busy} onAdd={add} />
  </div>;
}
