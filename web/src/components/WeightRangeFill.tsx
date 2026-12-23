import { useState } from 'react';
import type { Unit } from '../types';
import { parseTypedNumber } from '../lib/numberInput';
import { weightRange } from '../lib/weightRange';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { InlineError } from './ui/InlineError';

const EXAMPLE: Record<Unit, { from: string; to: string; every: string }> = {
  kg: { from: '5', to: '50', every: '2.5' },
  lb: { from: '5', to: '100', every: '5' }
};

/// Fills a weight list from a rack's lightest and heaviest weight and the gap between them, so a row
/// of dumbbells takes three numbers rather than a tick for each.
export function WeightRangeFill({ unit, busy, onAdd }: {
  unit: Unit;
  busy: boolean;
  /** Adds the weights to the list; says why when they cannot be added. */
  onAdd: (weights: number[]) => string | undefined;
}) {
  const [range, setRange] = useState({ from: '', to: '', every: '' });
  const [error, setError] = useState('');
  const read = (text: string) => parseTypedNumber(text, { decimals: 3 })?.value ?? null;
  const { weights, problem } = weightRange(read(range.from), read(range.to), read(range.every));

  function add() {
    const refused = problem ?? onAdd(weights);
    setError(refused ?? '');
    if (!refused) setRange({ from: '', to: '', every: '' });
  }

  const field = (key: keyof typeof range, label: string) => <Field name={`weight-range-${key}`} label={label} type="text" inputMode="decimal"
    placeholder={EXAMPLE[unit][key]} value={range[key]} disabled={busy}
    onChange={event => { setRange({ ...range, [key]: event.target.value }); setError(''); }}
    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />;

  return <div className="weight-range" role="group" aria-label={`Add a range of weights (${unit})`}>
    {field('from', `From (${unit})`)}
    {field('to', `To (${unit})`)}
    {field('every', `Every (${unit})`)}
    <Button variant="secondary" disabled={busy} onClick={add}>{weights.length ? `Add ${weights.length} weights` : 'Add range'}</Button>
    {error && <InlineError className="weight-range-error">{error}</InlineError>}
  </div>;
}
