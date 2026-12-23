import { Minus, Plus } from 'lucide-react';
import { restOptions } from '../lib/training';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { Select } from './ui/Select';
import './WorkoutExerciseRestDialog.css';

export function WorkoutExerciseRestDialog({ name, seconds, canUpdateProgram, onChange, onClose }: {
  name: string;
  seconds: number;
  canUpdateProgram: boolean;
  onChange: (seconds: number) => void;
  onClose: () => void;
}) {
  const options = restOptions(seconds);
  const at = options.findIndex(option => option.value === seconds);
  const shorter = options[at - 1];
  const longer = at >= 0 ? options[at + 1] : undefined;
  return <Modal title={`${name} rest timer`} onClose={onClose}>
    <div className="modal-body">
      <div className="rest-stepper">
        <Button aria-label="Shorter rest" disabled={!shorter} onClick={() => shorter && onChange(shorter.value)}><Minus size={18} /></Button>
        <Select ariaLabel="Rest duration" value={seconds} options={options} onChange={value => onChange(Number(value))} />
        <Button aria-label="Longer rest" disabled={!longer} onClick={() => longer && onChange(longer.value)}><Plus size={18} /></Button>
      </div>
      <p className="muted">Used from your next rest; one already running keeps its countdown. {canUpdateProgram
        ? 'Applies to this workout only, unless you update future workouts when you finish.'
        : 'Applies to this workout only.'}</p>
    </div>
    <div className="modal-actions">
      <Button variant="primary" onClick={onClose}>Done</Button>
    </div>
  </Modal>;
}
