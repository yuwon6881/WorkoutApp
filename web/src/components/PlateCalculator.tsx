import { useState } from 'react';
import { Check, ChevronDown, Minus, Plus, TriangleAlert } from 'lucide-react';
import type { Unit } from '../types';
import { Modal, useModalDismiss } from './ui/Modal';
import { Button } from './ui/Button';
import { PlateBar, formatPlate as format, plateTone } from './PlateBar';
import { usePlateSetup } from './usePlateSetup';
import { BAR_WEIGHTS, PLATE_SETS, defaultBar, loadBar, plateGridStep } from '../lib/plateMath';
import { toDisplay, toKg } from '../lib/training';
import './PlateCalculator.css';

const BAR_NAMES: Record<Unit, Record<number, string>> = {
  kg: { 20: 'Standard', 15: 'Women’s', 10: 'Technique', 25: 'Trap bar' },
  lb: { 45: 'Standard', 35: 'Women’s', 25: 'Technique', 55: 'Trap bar' }
};

interface PlateCalculatorProps {
  unit: Unit;
  /** The weight to open on, in kilograms (the set's load), or none to start from the empty bar. */
  initialKg?: number | null;
  /** The catalog equipment, which picks the bar until the lifter chooses another. */
  equipment?: string;
  /** Puts the loaded weight into the set the calculator was opened for. */
  onApply?: (kg: number) => void;
  onClose: () => void;
}

/// What to put on each side of the bar for a weight, drawn as the loaded bar and listed in words,
/// using the bar and plates this gym has. A weight the plates cannot make exactly says so and offers
/// the nearest weights either side, rather than rounding silently.
export function PlateCalculator(props: PlateCalculatorProps) {
  return (
    <Modal title="Plate calculator" onClose={props.onClose} className="plate-calculator-sheet" animateExit>
      <PlateCalculatorBody key={props.unit} {...props} />
    </Modal>
  );
}

function PlateCalculatorBody({ unit, initialKg, equipment, onApply, onClose }: PlateCalculatorProps) {
  const dismiss = useModalDismiss() ?? onClose;
  const { setup, update } = usePlateSetup(unit);
  const bar = setup.bar ?? defaultBar(equipment, unit);
  const initial = initialKg != null && initialKg > 0 ? toDisplay(initialKg, unit) : null;
  const [text, setText] = useState(() => initial != null ? format(initial) : format(bar));
  const [setupOpen, setSetupOpen] = useState(false);
  const typed = Number(text.replace(',', '.'));
  const target = text.trim() !== '' && Number.isFinite(typed) && typed >= 0 ? typed : null;
  const load = loadBar(target ?? bar, bar, setup.plates);
  const gridStep = plateGridStep(setup.plates, unit);
  const exact = target !== null && load.difference === 0;
  const underBar = target !== null && target < bar;
  const overLimit = (toKg(load.total, unit) ?? 0) > 1000 + 1e-9;
  const perSideTotal = (load.total - bar) / 2;

  const nudge = (direction: 1 | -1) => {
    const base = target ?? bar;
    // Steps land on the finest plate-pair grid so uneven plate sets (e.g. 25 and 10) reach every loadable weight.
    const snapped = direction > 0 ? Math.floor((base - bar) / gridStep + 1e-9) * gridStep + bar + gridStep
      : Math.ceil((base - bar) / gridStep - 1e-9) * gridStep + bar - gridStep;
    setText(format(Math.max(bar, snapped)));
  };
  const togglePlate = (plate: number) => {
    const has = setup.plates.includes(plate);
    // At least one plate stays on, or nothing could be loaded at all.
    if (has && setup.plates.length === 1) return;
    update({ ...setup, plates: has ? setup.plates.filter(value => value !== plate) : [...setup.plates, plate] });
  };

  return (
    <>
      <div className="plate-calculator-body">
        <div className="plate-target" role="group" aria-label="Target weight">
          <Button variant="secondary" className="plate-step" aria-label={`${format(gridStep)} ${unit} lighter`}
            disabled={(target ?? bar) <= bar} onClick={() => nudge(-1)}>
            <Minus size={22} aria-hidden="true" />
          </Button>
          <label className="plate-target-field">
            <span className="plate-target-caption">Target</span>
            <span className="plate-target-value">
              <span className="sr-only">Target weight in {unit}</span>
              <input className="plate-target-input"
                inputMode="decimal"
                enterKeyHint="done"
                value={text}
                // Sized to its digits, so the unit sits right after the number.
                style={{ width: `${Math.max(2, text.length) * 0.62}em` }}
                aria-invalid={target === null ? true : undefined}
                onChange={event => {
                  const cleaned = event.target.value.replace(/[^0-9.,]/g, '');
                  const parts = cleaned.split(/[.,]/);
                  setText(parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned);
                }}
                onFocus={event => event.currentTarget.select()}
              />
              <span className="plate-target-unit" aria-hidden="true">{unit}</span>
            </span>
          </label>
          <Button variant="secondary" className="plate-step" aria-label={`${format(gridStep)} ${unit} heavier`} onClick={() => nudge(1)}>
            <Plus size={22} aria-hidden="true" />
          </Button>
        </div>

        <figure className="plate-stage">
          <PlateBar perSide={load.perSide} unit={unit} setPlates={PLATE_SETS[unit]} />
          <dl className="plate-equation" aria-label="Loaded weight">
            <div><dt>Bar</dt><dd>{format(bar)}</dd></div>
            <span aria-hidden="true">+</span>
            <div><dt>Each side</dt><dd>{format(perSideTotal)} <small>× 2</small></dd></div>
            <span aria-hidden="true">=</span>
            <div className="is-total"><dt>Total</dt><dd>{format(load.total)} <small>{unit}</small></dd></div>
          </dl>
        </figure>

        <section className="plate-per-side" aria-label="Plates on each side">
          <h3>On each side</h3>
          {load.perSide.length ? (
            <ul>
              {load.perSide.map(({ plate, count }) => (
                <li key={plate} data-tone={plateTone(plate, PLATE_SETS[unit])}>
                  <i aria-hidden="true" />
                  <span className="plate-per-side-weight">{format(plate)} <small>{unit}</small></span>
                  <span className="plate-per-side-count">× {count}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nothing: just the bar.</p>
          )}
        </section>

        {target === null ? (
          <p className="plate-status is-warning" role="status"><TriangleAlert size={15} aria-hidden="true" />Enter a weight to load.</p>
        ) : overLimit ? (
          <p className="plate-status is-warning" role="status"><TriangleAlert size={15} aria-hidden="true" />That exceeds the 1,000 kg (2,200 lb) log limit.</p>
        ) : underBar ? (
          <p className="plate-status is-warning" role="status"><TriangleAlert size={15} aria-hidden="true" />That is under the {format(bar)} {unit} bar.</p>
        ) : exact ? (
          <p className="plate-status is-exact" role="status"><Check size={15} aria-hidden="true" />Loads exactly with these plates.</p>
        ) : (
          <div className="plate-status is-warning" role="status">
            <p><TriangleAlert size={15} aria-hidden="true" />{format(target)} {unit} can’t be made exactly. Nearest:</p>
            <div className="plate-nearest" role="group" aria-label="Nearest weights you can load">
              <Button variant="secondary" onClick={() => setText(format(load.total))}>{format(load.total)} {unit}</Button>
              {load.nextUp !== null && <Button variant="secondary" onClick={() => setText(format(load.nextUp!))}>{format(load.nextUp)} {unit}</Button>}
            </div>
          </div>
        )}

        <section className="plate-setup">
          <Button variant="tertiary" className="plate-setup-toggle" aria-expanded={setupOpen} onClick={() => setSetupOpen(value => !value)}>
            <span>Bar and plates</span>
            <span className="plate-setup-summary">{format(bar)} {unit} bar · {setup.plates.length} sizes</span>
            <ChevronDown size={16} aria-hidden="true" className="plate-setup-caret" />
          </Button>
          {setupOpen && (
            <div className="plate-setup-panel">
              <div className="plate-chip-group" role="group" aria-label="Bar">
                <span className="plate-chip-label">Bar</span>
                {BAR_WEIGHTS[unit].map(weight => (
                  <Button key={weight} variant="tertiary" className="plate-chip" aria-pressed={weight === bar}
                    onClick={() => update({ ...setup, bar: weight })}>
                    {format(weight)} {unit}<small>{BAR_NAMES[unit][weight]}</small>
                  </Button>
                ))}
              </div>
              <div className="plate-chip-group" role="group" aria-label="Plates at this gym">
                <span className="plate-chip-label">Plates at this gym</span>
                {PLATE_SETS[unit].map(plate => (
                  <Button key={plate} variant="tertiary" className="plate-chip is-plate" aria-pressed={setup.plates.includes(plate)}
                    data-tone={plateTone(plate, PLATE_SETS[unit])} onClick={() => togglePlate(plate)}>
                    <i aria-hidden="true" />{format(plate)}
                  </Button>
                ))}
              </div>
              <p className="plate-setup-note">Saved on this device.</p>
            </div>
          )}
        </section>
      </div>
      <div className="modal-actions">
        {onApply ? <>
          <Button variant="secondary" onClick={dismiss}>Close</Button>
          <Button variant="primary" disabled={target === null || load.total <= 0 || overLimit}
            onClick={() => { onApply(toKg(load.total, unit)!); dismiss(); }}>
            Use {format(load.total)} {unit}
          </Button>
        </> : <Button variant="primary" onClick={dismiss}>Done</Button>}
      </div>
    </>
  );
}
