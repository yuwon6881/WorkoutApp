import { useEffect, useRef, useState } from 'react';
import { formatTypedNumber, parseTypedNumber } from '../lib/numberInput';
import { WorkoutLoadKeypad } from './WorkoutLoadKeypad';

const LOAD_DECIMALS = 3;

/// Whether the main pointer is a finger. Only the way a number is typed follows it (the keypad
/// sheet instead of the system keyboard); the layout never does.
const touchPointer = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(pointer: coarse)').matches;

export type LoadKeypadOptions = {
  label: string;
  unit: string;
  stepLabel: string | null;
  stepDisabled?: boolean;
  /** The next allowed load from the one shown, in the display unit. */
  stepFrom: (from: number | null, direction: 1 | -1) => number | null;
};

/// The load cell of a set row. On a touch screen a tap opens the weight keypad
/// (WorkoutLoadKeypad.tsx), the twin of the reps keypad, with the exercise's weight steps beside
/// the number. With a mouse and keyboard it stays a text field with a decimal keypad rather than a
/// number input: Android keyboards in many locales offer only a comma, which a number input reads
/// as no value at all, and a half-typed "62." must not be saved or overwritten mid-keystroke. A tap
/// selects the prefilled load so a few digits replace it, and Done closes the keyboard.
export function WorkoutLoadInput({
  name,
  ariaLabel,
  value,
  onChange,
  onStep,
  keypad,
  validate
}: {
  name: string;
  ariaLabel: string;
  /** The load in the display unit, or null when unknown. */
  value: number | null;
  onChange: (value: number | null) => void;
  /** Arrow keys move to the next load the exercise allows. */
  onStep: (direction: 1 | -1, typed?: number | null) => void;
  keypad?: LoadKeypadOptions;
  validate: (value: number | null) => string | undefined;
}) {
  const [text, setText] = useState(() => formatTypedNumber(value, LOAD_DECIMALS));
  const [keypadOpen, setKeypadOpen] = useState(false);
  const [useKeypad] = useState(() => Boolean(keypad) && touchPointer());
  const input = useRef<HTMLInputElement>(null);
  const dirty = useRef(false);
  const parsed = parseTypedNumber(text, { decimals: LOAD_DECIMALS });
  const error = parsed ? validate(parsed.value) : 'Enter a weight with up to three decimal places.';
  const validEntry = parsed && !error && (parsed.complete || parsed.value !== null) ? parsed : null;

  useEffect(() => {
    if (!dirty.current) setText(formatTypedNumber(value, LOAD_DECIMALS));
  }, [value]);

  function commit(next: number | null) {
    if (next !== value && !validate(next)) onChange(next);
  }

  return (
    <>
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
        placeholder="—"
        value={text}
        onClick={() => { if (useKeypad) setKeypadOpen(true); }}
        onFocus={event => {
          const field = event.currentTarget;
          requestAnimationFrame(() => { if (document.activeElement === field) field.select(); });
        }}
        onBlur={() => {
          const next = dirty.current && validEntry ? validEntry.value : value;
          dirty.current = false;
          setText(formatTypedNumber(next, LOAD_DECIMALS));
          commit(next);
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); return; }
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          const typed = dirty.current ? validEntry?.value : undefined;
          dirty.current = false;
          setText(formatTypedNumber(value, LOAD_DECIMALS));
          onStep(event.key === 'ArrowUp' ? 1 : -1, typed);
        }}
        onChange={event => {
          dirty.current = true;
          setText(event.target.value);
        }}
      />
      {error && <span id={`${name}-error`} className="sr-only" role="alert">{error}</span>}
      {keypadOpen && keypad && (
        <WorkoutLoadKeypad
          label={keypad.label}
          unit={keypad.unit}
          value={value}
          stepLabel={keypad.stepLabel}
          stepDisabled={keypad.stepDisabled}
          onStep={keypad.stepFrom}
          validate={validate}
          onSave={commit}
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
