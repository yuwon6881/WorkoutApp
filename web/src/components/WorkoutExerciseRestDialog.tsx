import { restOptions } from '../lib/training';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { Select } from './ui/Select';

export function WorkoutExerciseRestDialog({ name, seconds, onChange, onClose }: {
  name: string;
  seconds: number;
  onChange: (seconds: number) => void;
  onClose: () => void;
}) {
  return <Modal title={`${name} rest timer`} onClose={onClose}>
    <div className="modal-body">
      <p className="muted">Adjust the rest interval between sets for this exercise.</p>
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
