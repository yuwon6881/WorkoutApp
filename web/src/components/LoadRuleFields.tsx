import { useRef } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { Unit } from '../types';
import { nextStepPreset, stepLadder, typedStep, type LoadMode, type LoadRuleDraft } from '../lib/loadRuleDraft';
import { AvailableWeightPicker } from './AvailableWeightPicker';
import { Button } from './ui/Button';
import { InlineError } from './ui/InlineError';
import { MotionPanel } from './ui/Motion';
import { SegmentedControl, type SegmentOption } from './ui/SegmentedControl';
import './LoadRuleEditor.css';

const MODES: readonly SegmentOption<LoadMode>[] = [
  { value: 'increment', label: 'Fixed step' },
  { value: 'weights', label: 'Set weights' },
  { value: 'reps', label: 'Reps only' }
];

/// How a weight goes up: by a fixed step, through a list of weights, or not at all. Used where the
/// choice saves itself (an exercise's Setup) and in the dialogs that save on a button.
export function LoadRuleFields({ unit, name, draft, onChange, onSettled, problem, busy = false, perSide = false }: {
  unit: Unit;
  name: string;
  draft: LoadRuleDraft;
  onChange: (draft: LoadRuleDraft) => void;
  /** The step field was left or Enter was pressed, so its value is final. */
  onSettled?: () => void;
  problem?: string;
  busy?: boolean;
  perSide?: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  const smaller = nextStepPreset(draft.step, -1, unit);
  const larger = nextStepPreset(draft.step, 1, unit);
  const ladder = stepLadder(draft.step, unit);
  const step = typedStep(draft.step);
  const errorId = `${name}-increment-error`;

  return <div className="load-rule-fields">
    <SegmentedControl<LoadMode> className="load-rule-modes" label="How weight goes up" value={draft.mode} options={MODES} disabled={busy}
      onChange={mode => onChange({ ...draft, mode })} />
    <MotionPanel motionKey={draft.mode}>
      {draft.mode === 'increment' && <div className="load-rule-body">
        <div className="load-stepper">
          <Button aria-label="Decrease increment" disabled={busy || smaller === null}
            onClick={() => onChange({ ...draft, step: String(smaller) })}><Minus size={18} aria-hidden="true" /></Button>
          {/* The whole well is the field, so a tap anywhere in it edits the number. */}
          <label className={`load-step-well${problem ? ' invalid' : ''}`}>
            <span className="sr-only">Weight increase ({unit})</span>
            <input ref={field} className="load-step-input" name={`${name}-increment`} type="text" inputMode="decimal" enterKeyHint="done" autoComplete="off" value={draft.step} disabled={busy}
              // The figure is only as wide as its digits, which keeps the unit beside it.
              style={{ width: `${Math.max(1, draft.step.length) + 0.4}ch` }}
              aria-invalid={problem ? true : undefined} aria-describedby={problem ? errorId : undefined}
              onFocus={event => event.currentTarget.select()}
              onChange={event => onChange({ ...draft, step: event.target.value })}
              onBlur={onSettled}
              onKeyDown={event => { if (event.key === 'Enter' && onSettled) { event.preventDefault(); event.currentTarget.blur(); } }} />
            <span className="load-step-unit" aria-hidden="true">{unit}</span>
          </label>
          <Button aria-label="Increase increment" disabled={busy || larger === null}
            onClick={() => onChange({ ...draft, step: String(larger) })}><Plus size={18} aria-hidden="true" /></Button>
        </div>
        {problem ? <InlineError id={errorId}>{problem}</InlineError> : ladder && <p className="load-step-ladder">
          <span>{ladder}</span>
          {perSide && step !== null && <span>{Number((step / 2).toFixed(3))} {unit} per side</span>}
        </p>}
      </div>}
      {draft.mode === 'weights' && <div className="load-rule-body">
        <AvailableWeightPicker unit={unit} weightsKg={draft.weightsKg} busy={busy} onChange={weightsKg => onChange({ ...draft, weightsKg })} />
        {problem && <InlineError>{problem}</InlineError>}
      </div>}
      {draft.mode === 'reps' && <div className="load-rule-body">
        <div className="load-step-well load-fixed">Same weight</div>
        <p className="load-step-ladder"><span>8 → 9 → 10 → 11 reps</span><span>When nothing heavier is available</span></p>
      </div>}
    </MotionPanel>
  </div>;
}
