import { restOptions } from '../lib/training';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { Select } from './ui/Select';

export function WorkoutExerciseRestDialog({ name, seconds, canUpdateProgram, onChange, onClose }: {
  name: string;
  seconds: number;
  canUpdateProgram: boolean;
  onChange: (seconds: number) => void;
  onClose: () => void;
}) {
  return <Modal title={`${name} rest timer`} onClose={onClose}>
    <div className="modal-body">
      <p className="muted">This sets the duration of new rests for this exercise. Any rest already running keeps its countdown.</p>
      <p className="muted">{canUpdateProgram
        ? 'This only changes this workout unless you choose to update future workouts when you finish.'
        : 'This only changes the current workout.'}</p>
      <label className="field">
        Rest duration
        <Select ariaLabel="Rest duration" value={seconds} options={restOptions(seconds)}
          onChange={value => onChange(Number(value))} />
      </label>
    </div>
    <div className="modal-actions">
      <Button variant="primary" onClick={onClose}>Done</Button>
    </div>
  </Modal>;
}
