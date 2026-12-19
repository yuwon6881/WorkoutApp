import { useRef, useState } from 'react';
import type { Unit } from '../types';
import { displayLoadSetting, loadSettingToKg } from '../lib/exerciseLoads';
import { parseTypedNumber } from '../lib/numberInput';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { MultiSelect } from './ui/Select';

type Weight = { key: string; label: string; kg: number };

const canonicalKey = (kg: number) => String(kg);
const weightOf = (kg: number, unit: Unit): Weight => ({ key: canonicalKey(kg), label: displayLoadSetting(kg, unit), kg });

export function AvailableWeightPicker({ unit, initial, busy, onChange }: {
  unit: Unit; initial: number[]; busy: boolean; onChange: (weights: number[]) => void;
}) {
  const [selected, setSelected] = useState<Weight[]>(() => initial.map(kg => weightOf(kg, unit)));
  const [knownWeights, setKnownWeights] = useState<Weight[]>(() => initial.map(kg => weightOf(kg, unit)));
  const [custom, setCustom] = useState('');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const interval = unit === 'kg' ? 2.5 : 5;
  const maximum = unit === 'kg' ? 1000 : 2200;
  // Standard rack options are keyed canonically so distinct stored weights never collide on a rounded label.
  const optionsByKey = new Map<string, Weight>();
  for (let i = 0; i <= Math.floor(maximum / interval); i++) {
    const display = i * interval;
    const kg = loadSettingToKg(display, unit);
    const key = canonicalKey(kg);
    optionsByKey.set(key, { key, label: String(display), kg });
  }
  for (const weight of knownWeights) {
    if (!optionsByKey.has(weight.key)) optionsByKey.set(weight.key, weight);
  }
  const byKey = new Map(optionsByKey);
  const options = [...optionsByKey.values()]
    .sort((a, b) => a.kg - b.kg)
    .map(weight => ({ value: weight.key, label: `${weight.label} ${unit}` }));

  function update(next: Weight[]) {
    const sorted = [...next].sort((a, b) => a.kg - b.kg);
    setSelected(sorted);
    onChange(sorted.map(weight => weight.kg));
    setError('');
  }
  function select(keys: string[]) {
    if (keys.length > 200) { setError('You can select at most 200 weights.'); return; }
    update(keys.map(key => byKey.get(key) ?? weightOf(Number(key), unit)));
  }
  function addCustom() {
    const parsed = parseTypedNumber(custom, { decimals: 3 });
    const value = parsed?.value ?? NaN;
    if (!custom.trim() || !parsed || !Number.isFinite(value) || value < 0 || loadSettingToKg(value, unit) > 1000 + 1e-9) {
      setError('Enter a weight between 0 and 1,000 kg (2,200 lb).');
      input.current?.focus();
      return;
    }
    const kg = loadSettingToKg(value, unit);
    const key = canonicalKey(kg);
    const duplicate = selected.some(weight => Math.abs(weight.kg - kg) <= 0.00051);
    if (!duplicate) {
      if (selected.length >= 200) { setError('You can select at most 200 weights.'); return; }
      const existing = byKey.get(key) ?? knownWeights.find(item => Math.abs(item.kg - kg) <= 0.00051);
      const weight = existing ?? { key, label: displayLoadSetting(kg, unit), kg };
      if (!knownWeights.some(item => item.key === weight.key)) setKnownWeights([...knownWeights, weight]);
      update([...selected, weight]);
    }
    setCustom('');
  }
  return <div className="load-weight-picker">
    <span className="load-weight-label">Available weights ({unit})</span>
    <MultiSelect ariaLabel={`Available weights (${unit})`} values={selected.map(weight => weight.key)}
      onChange={select} options={options} disabled={busy} placeholder="Select available weights"
      displayLabel={selected.length > 4 ? `${selected.slice(0, 3).map(weight => weight.label).join(', ')} ${unit} +${selected.length - 3} more` : undefined}
      footer={<div className="load-weight-custom">
        <Field ref={input} name="custom-available-weight" label={`Other weight (${unit})`} type="text" inputMode="decimal"
          value={custom} error={error} disabled={busy} onChange={event => { setCustom(event.target.value); setError(''); }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); addCustom(); } }} />
        <Button variant="secondary" disabled={busy} onClick={addCustom}>Add</Button>
      </div>} />
  </div>;
}
