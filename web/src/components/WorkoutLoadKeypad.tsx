import { useEffect, useState } from 'react';
import { Delete, SlidersHorizontal } from 'lucide-react';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { InlineError } from './ui/InlineError';
import { haptic } from '../lib/platform';
import { formatTypedNumber, parseTypedNumber } from '../lib/numberInput';
import type { LoadDirection, LoadStepper } from '../lib/loadStepper';
import type { LoadEntry } from '../lib/resistanceVariant';
import { LOAD_DECIMALS, LoadStepKey } from './LoadStepKey';
import './ui/RepsRirControl.css';
import './WorkoutLoadKeypad.css';

/// The weight entry sheet on touch screens, the twin of the reps keypad (ui/RepsRirControl.tsx):
/// the same large readout and thumb-sized keys, a decimal point instead of a locale's comma, and
/// either side of the number the weight one step away, so the next plate is one tap. Under the
/// number sits the rule those steps follow, which opens the exercise's weight settings. The first
/// digit replaces the prefilled load, as selecting the field's text did. Done saves, and Next saves and
/// turns the sheet into the set's reps; closing it any other way leaves the set as it was.
export function WorkoutLoadKeypad({ label, unit, entry, value, next, rule, onRule, validate, onSave, onNext, onClose }: {
  label: string;
  unit: string;
  entry: LoadEntry;
  /** The load in the display unit, or null when unknown. */
  value: number | null;
  next: LoadStepper['next'];
  /** How this exercise's weight moves, in words ("2.5 kg steps"). */
  rule: string;
  /** Opens the exercise's weight settings in place of this sheet. */
  onRule?: () => void;
  validate: (value: number | null) => string | undefined;
  onSave: (value: number | null) => void;
  /** Opens the set's reps in place of this sheet; absent when it has none to enter. */
  onNext?: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(() => formatTypedNumber(value, LOAD_DECIMALS));
  const [replace, setReplace] = useState(true);
  const [untouched, setUntouched] = useState(true);
  const [shownUnit, setShownUnit] = useState(unit);
  // Counts the steps taken so each one restarts the readout's roll, in the direction it went.
  const [roll, setRoll] = useState<{ count: number; direction: LoadDirection } | null>(null);
  useEffect(() => {
    if (unit !== shownUnit) {
      setShownUnit(unit);
      setText(formatTypedNumber(value, LOAD_DECIMALS));
      setReplace(true);
      setUntouched(true);
    } else if (untouched) {
      setText(formatTypedNumber(value, LOAD_DECIMALS));
    }
  }, [unit, value, shownUnit, untouched]);
  const parsed = parseTypedNumber(text, { decimals: LOAD_DECIMALS });
  const shown = parsed?.value ?? null;
  const error = untouched ? undefined : validate(shown);
  const type = (key: string) => {
    const typed = `${replace ? '' : text}${key}`.replace(/^0+(?=\d)/, '');
    const candidate = key === '.' && (replace || text === '') ? '0.' : typed;
    if (!parseTypedNumber(candidate, { decimals: LOAD_DECIMALS })) return;
    setText(candidate);
    setReplace(false);
    setUntouched(false);
  };
  const backspace = () => { setText(current => current.slice(0, -1)); setReplace(false); setUntouched(false); };
  const stepTo = (to: number | null, direction: LoadDirection) => {
    setText(formatTypedNumber(to, LOAD_DECIMALS));
    setRoll(last => ({ count: (last?.count ?? 0) + 1, direction }));
    setReplace(true);
    setUntouched(false);
  };
  const save = () => {
    if (error) return;
    haptic('tick');
    onSave(untouched ? value : shown);
    onClose();
  };

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (/^\d$/.test(event.key)) { event.preventDefault(); type(event.key); }
      else if (event.key === '.' || event.key === ',') { event.preventDefault(); type('.'); }
      else if (event.key === 'Backspace') { event.preventDefault(); backspace(); }
      else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        const direction = event.key === 'ArrowUp' ? 1 : -1;
        const to = next(shown, direction);
        if (to !== shown) stepTo(to, direction);
      }
      else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) { event.preventDefault(); save(); }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  });

  const stepKey = (direction: LoadDirection) => <LoadStepKey direction={direction} from={shown} next={next} unit={unit}
    entry={entry} onStep={stepTo} className="load-step-key" showTarget />;

  return (
    <Modal title="Weight" onClose={onClose} className="reps-rir-modal load-keypad-modal">
      <div className="modal-body reps-rir-entry">
        <p>{label}</p>
        <div className="load-entry-row">
          {stepKey(-1)}
          <div className="load-entry-readout">
            <div className="reps-entry-value" aria-live="polite">
              <strong key={roll?.count ?? 0} data-roll={roll ? roll.direction === 1 ? 'up' : 'down' : undefined}>{text || '—'}</strong><span>{unit}</span>
            </div>
            {onRule
              ? <Button variant="tertiary" className="load-entry-rule" aria-label={`${rule}. Change weight settings`}
                onClick={() => { onClose(); onRule(); }}>{rule}<SlidersHorizontal size={14} aria-hidden="true" /></Button>
              : <span className="load-entry-rule">{rule}</span>}
          </div>
          {stepKey(1)}
        </div>
        {error && <InlineError className="load-entry-error">{error}</InlineError>}
        <div className={`reps-entry-keypad load-entry-keypad ${onNext ? 'with-next' : ''}`.trim()} role="group" aria-label="Numeric keypad">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(digit => <Button key={digit} variant="tertiary" className="reps-key"
            onClick={() => type(String(digit))}>{digit}</Button>)}
          <Button variant="tertiary" className="reps-key load-key-point" aria-label="Decimal point" onClick={() => type('.')}>.</Button>
          <Button variant="tertiary" className="reps-key reps-key-zero" onClick={() => type('0')}>0</Button>
          <Button variant="tertiary" className="reps-key reps-keypad-delete" aria-label="Delete last digit" onClick={backspace}><Delete size={22} /></Button>
          <Button variant="tertiary" className="reps-key reps-keypad-clear" onClick={() => { setText(''); setReplace(false); setUntouched(false); }}>Clear</Button>
          {onNext && <Button variant="tertiary" className="reps-key reps-keypad-next" aria-label="Next: reps" disabled={!!error} onClick={event => {
            // The reps sheet stands where this one was, so this one must not be seen sinking away.
            const sheet = event.currentTarget.closest('dialog');
            if (sheet) sheet.dataset.leaving = '';
            save();
            onNext();
          }}>Next</Button>}
          <Button variant="primary" className="reps-key reps-keypad-done" disabled={!!error} onClick={save}>Done</Button>
        </div>
      </div>
    </Modal>
  );
}
