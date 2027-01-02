import { useEffect, useRef, useState } from 'react';
import { formatTypedNumber, parseTypedNumber } from '../lib/numberInput';
import type { LoadDirection, LoadStepper } from '../lib/loadStepper';
import type { LoadEntry } from '../lib/resistanceVariant';
import { LOAD_DECIMALS, LoadStepKey } from './LoadStepKey';
import { WorkoutLoadKeypad } from './WorkoutLoadKeypad';
import './WorkoutLoadInput.css';

/// Whether the main pointer is a finger. Only the way a number is typed follows it (the keypad
/// sheet instead of the system keyboard); the layout never does.
const touchPointer = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(pointer: coarse)').matches;

/// The load cell of a set row. On a touch screen a tap opens the weight keypad
/// (WorkoutLoadKeypad.tsx), the twin of the reps keypad, with the exercise's next weights beside
/// the number. With a mouse and keyboard it stays a text field, with − and + either side of it and the
/// arrow keys doing the same, and a decimal keypad rather than a number input: Android keyboards in
/// many locales offer only a comma, which a number input reads as no value at all, and a half-typed
/// "62." must not be saved or overwritten mid-keystroke. A tap selects the prefilled load so a few
/// digits replace it, and Done closes the keyboard.
export function WorkoutLoadInput({ name, setName, ariaLabel, keypadLabel, unit, entry, value, next, rule, onRule, onNext, onChange, validate }: {
  name: string;
  /** The set this load belongs to ("Squat set 1"). */
  setName: string;
  ariaLabel: string;
  keypadLabel: string;
  unit: string;
  entry: LoadEntry;
  /** The load in the display unit, or null when unknown. */
  value: number | null;
  /** The next load the exercise allows from the one given. */
  next: LoadStepper['next'];
  rule: string;
  onRule?: () => void;
  /** Opens the set's reps once the weight is in. */
  onNext?: () => void;
  onChange: (value: number | null) => void;
  validate: (value: number | null) => string | undefined;
}) {
  const [text, setText] = useState(() => formatTypedNumber(value, LOAD_DECIMALS));
  const [keypadOpen, setKeypadOpen] = useState(false);
  const [useKeypad] = useState(touchPointer);
  const input = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);
  const parsed = parseTypedNumber(text, { decimals: LOAD_DECIMALS });
  const error = parsed ? validate(parsed.value) : 'Enter a weight with up to three decimal places.';
  const validEntry = parsed && !error && (parsed.complete || parsed.value !== null) ? parsed : null;
  // A step starts from what is typed, once it reads as a weight.
  const from = dirty.current && validEntry ? validEntry.value : value;

  useEffect(() => {
    if (!dirty.current) setText(formatTypedNumber(value, LOAD_DECIMALS));
  }, [value]);

  function commit(to: number | null) {
    if (to !== value && !validate(to)) onChange(to);
  }

  function stepTo(to: number | null) {
    dirty.current = false;
    setText(formatTypedNumber(to, LOAD_DECIMALS));
    commit(to);
  }

  const stepKey = (direction: LoadDirection) => !useKeypad && <LoadStepKey direction={direction} from={from} next={next}
    unit={unit} entry={entry} owner={setName} onStep={stepTo} className="load-field-step" />;

  return (
    <>
      {stepKey(-1)}
      <input
        ref={input}
        name={name}
        role="spinbutton"
        aria-label={ariaLabel}
        aria-valuenow={error ? undefined : parsed?.value ?? undefined}
        aria-valuemin={0}
        aria-invalid={error ? true : undefined}
        title={error}
        aria-describedby={error ? `${name}-error` : undefined}
        aria-haspopup={useKeypad ? 'dialog' : undefined}
        aria-expanded={useKeypad ? keypadOpen : undefined}
        type="text"
        inputMode={useKeypad ? 'none' : 'decimal'}
        enterKeyHint="done"
        autoComplete="off"
        data-long={text.length + (entry === 'added' || entry === 'assistance' ? 1 : 0) > 5 || undefined}
        placeholder="—"
        value={text}
        onClick={() => { if (useKeypad) setKeypadOpen(true); }}
        onFocus={event => {
          const field = event.currentTarget;
          requestAnimationFrame(() => { if (document.activeElement === field) field.select(); });
        }}
        onBlur={() => {
          const typed = dirty.current && validEntry ? validEntry.value : value;
          dirty.current = false;
          setText(formatTypedNumber(typed, LOAD_DECIMALS));
          commit(typed);
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); return; }
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          stepTo(next(from, event.key === 'ArrowUp' ? 1 : -1));
        }}
        onChange={event => {
          dirty.current = true;
          setText(event.target.value);
        }}
      />
      {stepKey(1)}
      {error && <span id={`${name}-error`} className="sr-only" role="alert">{error}</span>}
      {keypadOpen && (
        <WorkoutLoadKeypad
          label={keypadLabel}
          unit={unit}
          entry={entry}
          value={value}
          next={next}
          rule={rule}
          onRule={onRule}
          validate={validate}
          onSave={commit}
          onNext={onNext}
          onClose={() => {
            setKeypadOpen(false);
            // Leaving the field unfocused keeps the system keyboard from opening behind the sheet.
            input.current?.blur();
          }}
        />
      )}
    </>
  );
}
