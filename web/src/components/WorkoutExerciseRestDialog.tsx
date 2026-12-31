import { Minus, Plus } from 'lucide-react';
import { LONGEST_REST_SECONDS, formatRest, restOptions, steppedRest } from '../lib/training';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { SelectionIndicator } from './ui/Motion';
import './ui/SegmentedControl.css';
import './WorkoutExerciseRestDialog.css';

const PRESETS = restOptions();

/// One exercise's rest. The usual lengths are one tap each, and the steps either side of the figure
/// reach the ones between them. Every press is the change; Done only closes.
export function WorkoutExerciseRestDialog({ name, seconds, canUpdateProgram, onChange, onClose }: {
  name: string;
  seconds: number;
  canUpdateProgram: boolean;
  onChange: (seconds: number) => void;
  onClose: () => void;
}) {
  return <Modal title={`${name} rest timer`} onClose={onClose}>
    <div className="modal-body rest-dialog-body">
      <div className="rest-stepper">
        <Button aria-label="Shorter rest" disabled={seconds <= 0} onClick={() => onChange(steppedRest(seconds, -1))}><Minus size={18} aria-hidden="true" /></Button>
        <div className="rest-figure" role="status" aria-label={formatRest(seconds)}><RestFigure seconds={seconds} /></div>
        <Button aria-label="Longer rest" disabled={seconds >= LONGEST_REST_SECONDS} onClick={() => onChange(steppedRest(seconds, 1))}><Plus size={18} aria-hidden="true" /></Button>
      </div>
      <SelectionIndicator className="segmented rest-presets" role="group" ariaLabel="Rest duration" active={String(seconds)}>
        {PRESETS.map(({ value, label }) => <Button key={value} variant="tertiary" data-selection-key={String(value)}
          className={value === seconds ? 'is-selected' : undefined} aria-pressed={value === seconds}
          onClick={() => { if (value !== seconds) onChange(value); }}>{label}</Button>)}
      </SelectionIndicator>
      <p className="muted rest-dialog-note">{canUpdateProgram
        ? 'Starts with your next rest. This workout only, unless you update future workouts when you finish.'
        : 'Starts with your next rest, in this workout only.'}</p>
    </div>
    <div className="modal-actions">
      <Button variant="primary" onClick={onClose}>Done</Button>
    </div>
  </Modal>;
}

/// "2m 30s" with the numbers large and their units quiet beside them.
function RestFigure({ seconds }: { seconds: number }) {
  const parts = formatRest(seconds).match(/\d+|[ms]/g);
  if (!parts || seconds <= 0) return <>{formatRest(seconds)}</>;
  return <>{parts.map((part, index) => /\d/.test(part) ? <span key={index}>{part}</span> : <span key={index} className="rest-unit">{part}</span>)}</>;
}
