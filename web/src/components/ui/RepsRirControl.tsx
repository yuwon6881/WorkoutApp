import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Delete, Flame, Minus, Plus } from 'lucide-react';
import { Button } from './Button';
import { Modal } from './Modal';
import { getRirColorClass, RirChips } from './RpeControl';
import './RepsRirControl.css';
import { haptic } from '../../lib/platform';
import { validateInteger } from '../../lib/validation';
import {InlineError} from './InlineError';
import { useHoldRepeat } from './useHoldRepeat';

const MOST_REPS = 1000;

type Entry = { text: string; rir: number | null; replace: boolean; inPlace: boolean };
/** Opens the keypad from elsewhere in the set's row. */
export type RepsEntryHandle = { openInPlace: () => void };

const stepped = (text: string, direction: 1 | -1) => Math.min(MOST_REPS, Math.max(1, (Number(text) || 0) + direction));

/// One rep fewer or more, either side of the count; held, it keeps stepping.
function RepStepKey({ direction, text, onStep }: { direction: 1 | -1; text: string; onStep: (direction: 1 | -1) => void }) {
  const moves = String(stepped(text, direction)) !== text && (direction === 1 || text !== '');
  const hold = useHoldRepeat(() => {
    if (!moves) return false;
    haptic('tick');
    onStep(direction);
    return true;
  });
  const Sign = direction === 1 ? Plus : Minus;
  return <Button variant="secondary" className="reps-step-key" disabled={!moves} aria-label={direction === 1 ? 'One rep more' : 'One rep fewer'} {...hold}>
    <Sign size={22} aria-hidden="true" />
  </Button>;
}

export function RepsRirControl({ ref, name, label, hint = null, targetRir = [], reps, rir, trackRir, onChange }: {
  ref?: Ref<RepsEntryHandle>;
  name: string;
  label: string;
  /** The set's target, shown under its name in the sheet so the planned numbers stay in view. */
  hint?: string | null;
  /** The prescribed effort choices, marked on the chips. */
  targetRir?: number[];
  reps: number | null;
  rir: number | null;
  trackRir: boolean;
  onChange: (reps: number | null, rir: number | null) => void;
}) {
  const [entry, setEntry] = useState<Entry | null>(null);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);
  const open = (inPlace = false) => {
    input.current?.blur();
    setError('');
    setEntry({ text: reps === null ? '' : String(reps), rir, replace: true, inPlace });
  };
  useImperativeHandle(ref, () => ({ openInPlace: () => open(true) }));
  const close = () => {
    input.current?.blur();
    setEntry(null);
  };
  const digit = (value: string) => setEntry(current => {
    if (!current) return current;
    const text = `${current.replace ? '' : current.text}${value}`.replace(/^0+(?=\d)/, '');
    return Number(text) <= MOST_REPS ? { ...current, text, replace: false } : current;
  });
  const step = (direction: 1 | -1) => setEntry(current => current ? { ...current, text: String(stepped(current.text, direction)), replace: true } : current);
  const backspace = () => setEntry(current => current ? { ...current, text: current.text.slice(0, -1), replace: false } : current);
  const commit = (selectedRir: number | null) => {
    if (!entry) return;
    const value = entry.text === '' ? null : Number(entry.text);
    const failure = validateInteger(value, 1, MOST_REPS, 'Reps');
    if (failure) { setError(failure); return; }
    haptic('tick');
    onChange(value, selectedRir);
    close();
  };
  const save = () => { if (entry) commit(entry.rir); };
  const selectRir = (value: number | null) => commit(value);

  useEffect(() => {
    // Discarding the modal must unfocus the input so mobile virtual keyboards do not reopen.
    if (entry) {
      wasOpen.current = true;
    } else if (wasOpen.current) {
      wasOpen.current = false;
      input.current?.blur();
      window.requestAnimationFrame?.(() => {
        input.current?.blur();
      });
    }
  }, [entry]);

  useEffect(() => {
    if (!entry) return;
    const key = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (/^\d$/.test(event.key)) { event.preventDefault(); digit(event.key); }
      else if (event.key === 'Backspace') { event.preventDefault(); backspace(); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); step(1); }
      else if (event.key === 'ArrowDown') { event.preventDefault(); if (entry.text !== '') step(-1); }
      else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault(); save();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [entry]);

  return <div className="set-input-cell reps-cell combined-reps-cell">
    <input ref={input} name={name} aria-label={`${label} reps`} type="number" inputMode="none"
      placeholder="—" value={reps ?? ''} aria-haspopup="dialog" aria-expanded={!!entry}
      min="1" max="1000"
      aria-valuetext={trackRir ? `${reps ?? 'No reps'} reps, ${rir === null ? 'RIR unset' : `${rir >= 5 ? '5+' : rir} RIR`}` : undefined}
      onClick={() => open()}
      onWheel={event => event.currentTarget.blur()}
      onKeyDown={event => {
        if (event.key === '-' || event.key === '+' || event.key === 'e' || event.key === '.') {
          event.preventDefault();
          return;
        }
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
      }}
      onChange={event => {
        const val = event.target.value;
        if (val === '') { onChange(null, rir); return; }
        const parsed = Number.parseInt(val, 10);
        if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= 1000) onChange(parsed, rir);
      }} />
    {trackRir && <span className={`reps-rir-badge ${getRirColorClass(rir)}`} aria-hidden="true">
      {rir === null ? <Flame size={12} className="reps-rir-flame" aria-hidden="true" /> : rir >= 5 ? '5+' : Math.round(rir)}
    </span>}
    {entry && <Modal title={trackRir ? 'Reps & RIR' : 'Reps'} onClose={close} className={`reps-rir-modal ${entry.inPlace ? 'in-place' : ''}`.trim()}>
      <div className="modal-body reps-rir-entry">
        <p>{label}{hint && <span className="reps-entry-hint">Target {hint}</span>}</p>
        <div className="reps-entry-row">
          <RepStepKey direction={-1} text={entry.text} onStep={step} />
          <div className="reps-entry-value" aria-live="polite"><strong>{entry.text || '—'}</strong><span>reps</span></div>
          <RepStepKey direction={1} text={entry.text} onStep={step} />
        </div>
        {error && <InlineError>{error}</InlineError>}
        {trackRir && <div className="reps-entry-effort">
          <span className="muted">Reps in reserve</span>
          <div className="reps-entry-effort-rail"><RirChips value={entry.rir} ariaLabel={`${label} RIR`}
            targets={targetRir} onChange={selectRir} /></div>
        </div>}
        {/* Digits on the left; delete, clear and a tall Done down the right edge, under the thumb. */}
        <div className="reps-entry-keypad" role="group" aria-label="Numeric keypad">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(value => <Button key={value} variant="tertiary" className="reps-key"
            onClick={() => digit(String(value))}>{value}</Button>)}
          <Button variant="tertiary" className="reps-key reps-key-zero" onClick={() => digit('0')}>0</Button>
          <Button variant="tertiary" className="reps-key reps-keypad-delete" aria-label="Delete last rep digit" onClick={backspace}><Delete size={22} /></Button>
          <Button variant="tertiary" className="reps-key reps-keypad-clear" onClick={() => setEntry(current => current ? { ...current, text: '' } : current)}>Clear</Button>
          <Button variant="primary" className="reps-key reps-keypad-done" onClick={save}>Done</Button>
        </div>
      </div>
    </Modal>}
  </div>;
}
