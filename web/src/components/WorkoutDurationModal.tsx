import { useId, useRef, useState, type FormEvent } from 'react';
import type { Session } from '../types';
import { showDuration } from '../lib/training';
import { Modal } from './ui/Modal';
import { Field } from './ui/Field';
import { Button } from './ui/Button';
import { InlineError } from './ui/InlineError';
import './WorkoutDurationModal.css';
import { serverNow } from '../lib/serverClock';

const MIN_DURATION_SECONDS = 60;
const MAX_DURATION_SECONDS = 24 * 60 * 60;

function currentElapsedSeconds(session: Pick<Session, 'startedAt' | 'pausedAt' | 'pausedSeconds'>): number {
  const at = session.pausedAt ? Date.parse(session.pausedAt) : serverNow();
  return Math.max(0, Math.floor((at - Date.parse(session.startedAt)) / 1000) - (session.pausedSeconds ?? 0));
}

export function WorkoutDurationModal({
  session,
  busy,
  onSave,
  onClose
}: {
  session: Pick<Session, 'startedAt' | 'pausedAt' | 'pausedSeconds'>;
  busy: boolean;
  onSave: (durationSeconds: number) => Promise<boolean>;
  onClose: () => void;
}) {
  const initialSeconds = currentElapsedSeconds(session);
  const initialMinutes = Math.max(1, Math.round(initialSeconds / 60));
  const [hours, setHours] = useState(String(Math.floor(initialMinutes / 60)));
  const [minutes, setMinutes] = useState(String(initialMinutes % 60));
  const [error, setError] = useState('');
  const errorId = useId();
  const hoursRef = useRef<HTMLInputElement>(null);
  const minutesRef = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmedHours = hours.trim();
    const trimmedMinutes = minutes.trim();
    const parsedHours = trimmedHours === '' ? 0 : Number(trimmedHours);
    const parsedMinutes = trimmedMinutes === '' ? 0 : Number(trimmedMinutes);

    if (!Number.isInteger(parsedHours) || parsedHours < 0 || parsedHours > 24) {
      setError('Enter whole hours between 0 and 24.');
      hoursRef.current?.focus();
      return;
    }
    if (!Number.isInteger(parsedMinutes) || parsedMinutes < 0 || parsedMinutes > 59) {
      setError('Enter whole minutes between 0 and 59.');
      minutesRef.current?.focus();
      return;
    }

    const totalSeconds = (parsedHours * 60 + parsedMinutes) * 60;
    if (totalSeconds < MIN_DURATION_SECONDS || totalSeconds > MAX_DURATION_SECONDS) {
      setError('Duration must be between 1 minute and 24 hours.');
      (parsedHours === 0 ? minutesRef : hoursRef).current?.focus();
      return;
    }

    setError('');
    if (await onSave(totalSeconds)) onClose();
  }

  return (
    <Modal title="Adjust duration" onClose={onClose} className="workout-duration-dialog">
      <form className="dialog-form" noValidate onSubmit={event => void submit(event)}>
        <div className="modal-body workout-duration-form">
          <div className="workout-duration-fields">
            <Field
              ref={hoursRef}
              label="Hours"
              type="number"
              inputMode="numeric"
              min={0}
              max={24}
              step={1}
              value={hours}
              disabled={busy}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              onChange={event => { setHours(event.target.value); if (error) setError(''); }}
            />
            <Field
              ref={minutesRef}
              label="Minutes"
              type="number"
              inputMode="numeric"
              min={0}
              max={59}
              step={1}
              value={minutes}
              disabled={busy}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              onChange={event => { setMinutes(event.target.value); if (error) setError(''); }}
            />
          </div>
          {error && <InlineError id={errorId}>{error}</InlineError>}
          <p className="workout-duration-current">
            The clock reads <strong>{showDuration(initialSeconds)}</strong> now, without pauses.
          </p>
        </div>
        <div className="modal-actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>Save</Button>
        </div>
      </form>
    </Modal>
  );
}
