import { useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { Unit } from '../types';
import { displayLoadSetting, loadSettingToKg, type LoadRule } from '../lib/exerciseLoads';
import { parseTypedNumber } from '../lib/numberInput';
import { validateExerciseLoads } from '../lib/validation';
import { stepLoad } from '../lib/loadStepper';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { MotionPanel } from './ui/Motion';
import { SegmentedControl, type SegmentOption } from './ui/SegmentedControl';
import { AvailableWeightPicker } from './AvailableWeightPicker';
import './LoadRuleEditor.css';
import {InlineError} from './ui/InlineError';

type Mode = 'increment' | 'weights' | 'reps';

const MODES: readonly SegmentOption<Mode>[] = [
  { value: 'increment', label: 'Fixed step' },
  { value: 'weights', label: 'Set weights' },
  { value: 'reps', label: 'Reps only' }
];

/// The next few weights a step gives, from a load most lifters recognise, so the number typed is seen
/// at work before it is saved.
function stepExample(step: number | null, unit: Unit): string | null {
  if (step === null || step <= 0) return null;
  const weights = [stepLoad((unit === 'kg' ? 20 : 45) - 0.05, 1, { step })];
  while (weights.length < 4) weights.push(stepLoad(weights[weights.length - 1], 1, { step }));
  return `${weights.map(weight => Number(weight!.toFixed(3))).join(' → ')} ${unit}`;
}

export function LoadRuleEditor({ unit, rule, name, inheritText, inheritedStepKg, inheritedLoadsKg, perSide = false, busy, onSubmit, onCancel }: {
  unit: Unit; rule: LoadRule; name: string; inheritText?: string; inheritedStepKg?: number | null; inheritedLoadsKg?: number[] | null; perSide?: boolean;
  busy: boolean; onSubmit: (rule: LoadRule) => void; onCancel: () => void;
}) {
  const hasOwnRule = rule.loadStepKg !== null || rule.availableLoadsKg !== null;
  const effectiveLoads = hasOwnRule ? rule.availableLoadsKg : inheritedLoadsKg;
  const effectiveStep = hasOwnRule ? rule.loadStepKg : inheritedStepKg;
  const [mode, setMode] = useState<Mode>(() => effectiveLoads ? 'weights' : effectiveStep === 0 ? 'reps' : 'increment');
  const initialStep = effectiveStep == null ? '' : displayLoadSetting(effectiveStep, unit);
  const [step, setStep] = useState(initialStep && initialStep !== '0' ? initialStep : unit === 'kg' ? '2.5' : '5');
  const [weights, setWeights] = useState<number[]>(effectiveLoads ?? []);
  const [fieldError, setFieldError] = useState('');
  const stepField = useRef<HTMLInputElement>(null);
  const presets = unit === 'kg' ? [0.5, 1, 1.25, 2, 2.5, 5, 10, 20, 50] : [1, 2.5, 5, 10, 15, 20, 25, 50, 100, 110];
  const parsedStep = parseTypedNumber(step, { decimals: 3 })?.value ?? null;
  function move(direction: 1 | -1) {
    if (parsedStep === null || !Number.isFinite(parsedStep)) return;
    const next = direction === 1 ? presets.find(value => value > parsedStep + 1e-8) : [...presets].reverse().find(value => value < parsedStep - 1e-8);
    if (next !== undefined) setStep(String(next));
    setFieldError('');
  }
  function choose(next: Mode) {
    setMode(next);
    setFieldError('');
  }
  function submit() {
    // Saving an untouched fixed-step rule keeps its original unit on the server instead of overwriting it.
    if (hasOwnRule && mode === 'increment' && rule.loadStepKg !== null && rule.loadStepKg > 0 &&
      rule.availableLoadsKg === null && step === initialStep) {
      onCancel();
      return;
    }
    const raw = mode === 'weights' ? weights.join(', ') : mode === 'reps' ? '0' : step;
    const enteredStep = mode === 'increment' ? parsedStep : null;
    const values = mode === 'weights' ? weights
      : [mode === 'reps' ? 0 : step === initialStep && effectiveStep != null ? effectiveStep : loadSettingToKg(enteredStep ?? NaN, unit)];
    const invalid = mode === 'increment' && raw.trim() && values[0] === 0
      ? 'Enter an increment greater than zero, or choose Reps only.'
      : validateExerciseLoads(raw, values, mode === 'weights');
    if (invalid) { setFieldError(invalid); if (mode === 'increment') stepField.current?.focus(); return; }
    onSubmit(mode === 'weights' ? { loadStepKg: null, availableLoadsKg: values } : { loadStepKg: values[0], availableLoadsKg: null });
  }
  const example = stepExample(parsedStep, unit);
  const perSideText = perSide && parsedStep !== null && parsedStep > 0 ? ` ${Number((parsedStep / 2).toFixed(3))}\u00a0${unit} per side.` : '';
  return <form className="load-rule-editor" noValidate onSubmit={event => { event.preventDefault(); submit(); }}>
    {!hasOwnRule && inheritText && <p className="load-rule-source">{inheritText}</p>}
    <div className="load-rule-mode">
      <span className="load-rule-heading" aria-hidden="true">How weight goes up</span>
      <SegmentedControl<Mode> className="load-rule-modes" label="How weight goes up" value={mode} options={MODES} disabled={busy} onChange={choose} />
    </div>
    <MotionPanel motionKey={mode}>
    {mode === 'increment' && <div className="load-rule-body">
      <div className="load-stepper">
        <Button className="load-stepper-minus" aria-label="Decrease increment" disabled={busy || parsedStep === null || parsedStep <= presets[0]} onClick={() => move(-1)}>
          <Minus size={16} aria-hidden="true" />
        </Button>
        <Field ref={stepField} className="load-stepper-field" name={`${name}-increment`} label={`Weight increase (${unit})`} type="text" inputMode="decimal"
          value={step} error={fieldError} disabled={busy} onChange={event => { setStep(event.target.value); setFieldError(''); }} />
        <Button className="load-stepper-plus" aria-label="Increase increment" disabled={busy || parsedStep === null || parsedStep >= presets[presets.length - 1]} onClick={() => move(1)}>
          <Plus size={16} aria-hidden="true" />
        </Button>
        <p className="load-stepper-hint">Total weight added in one step.{perSideText}</p>
      </div>
      {example && <p className="load-step-example"><span>For example</span><strong>{example}</strong></p>}
    </div>}
    {mode === 'weights' && <div className="load-rule-body">
      <AvailableWeightPicker unit={unit} initial={weights} busy={busy} onChange={next => { setWeights(next); setFieldError(''); }} />
      {fieldError ? <InlineError className="load-rule-error">{fieldError}</InlineError> : <p>Suggested weights come only from this list.</p>}
    </div>}
    {mode === 'reps' && <div className="load-rule-body"><p>Keep the same weight and progress by reps.</p></div>}
    </MotionPanel>
    <div className="modal-actions load-rule-actions">
      {hasOwnRule && <Button variant="tertiary" disabled={busy} className="load-rule-reset" onClick={() => onSubmit({ loadStepKg: null, availableLoadsKg: null })}>Use default</Button>}
      <Button variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
      <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save weights'}</Button>
    </div>
  </form>;
}
