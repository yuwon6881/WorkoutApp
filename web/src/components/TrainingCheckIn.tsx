import { useEffect, useState, type FormEvent } from 'react';
import { call } from '../lib/api';
import { localDate } from '../lib/training';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Modal } from './ui/Modal';

type TrainingCheckInRecord = {
  sleepHours: number | null;
  soreness: number | null;
  energy: number | null;
  revision: string;
};

export function TrainingCheckIn() {
  const [open, setOpen] = useState(false);
  return <>
    <div className="modal-actions training-check-in-action">
      <Button onClick={() => setOpen(true)}>Daily check-in</Button>
    </div>
    {open && <CheckInDialog onClose={() => setOpen(false)} />}
  </>;
}

function CheckInDialog({ onClose }: { onClose: () => void }) {
  const today = localDate(new Date());
  const [date, setDate] = useState(today);
  const [record, setRecord] = useState<TrainingCheckInRecord | null>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const path = '/api/training-check-ins/' + date;

  useEffect(() => {
    if (!date) return;
    const controller = new AbortController();
    call<TrainingCheckInRecord[]>(`/api/personal-api/training-check-ins?from=${date}&to=${date}`,
      'GET', undefined, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setRecord(rows[0] ?? null); })
      .catch((error: Error) => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [date, readAttempt]);

  function changeDate(value: string) {
    setDate(value);
    setRecord(undefined);
    setError('');
    setConfirmDelete(false);
  }

  async function mutate(method: 'PUT' | 'DELETE', input?: object) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await call(method === 'DELETE' ? `${path}?revision=${record!.revision}` : path, method, input);
      onClose();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    function value(name: string) {
      const raw = data.get(name);
      return raw === '' || raw === null ? null : Number(raw);
    }

    const input = { sleepHours: value('sleepHours'), soreness: value('soreness'), energy: value('energy'),
      expectedRevision: record?.revision ?? null };
    if (input.sleepHours === null && input.soreness === null && input.energy === null) {
      setError('Enter at least one check-in value.');
      return;
    }
    void mutate('PUT', input);
  }

  return <Modal title="Daily check-in" onClose={() => { if (!busy) onClose(); }}>
    <div className="modal-body">
      <Field type="date" label="Check-in date" min="2000-01-01" max={today}
        value={date} disabled={busy} onChange={event => changeDate(event.currentTarget.value)} />
      {date && record === undefined && !error && <p role="status">Loading check-in…</p>}
      {record !== undefined && <form key={date} onSubmit={save}>
        <div className="form-grid-two">
          <Field label="Sleep (hours)" name="sleepHours" type="number" min={0} max={24} step="any"
            disabled={busy} defaultValue={record?.sleepHours ?? ''} />
          <Field label="Soreness (1 none, 5 severe)" name="soreness" type="number" min={1} max={5}
            disabled={busy} defaultValue={record?.soreness ?? ''} />
          <Field label="Energy (1 low, 5 high)" name="energy" type="number" min={1} max={5}
            disabled={busy} defaultValue={record?.energy ?? ''} />
        </div>
        <div className="modal-actions">
          {record && <Button variant={confirmDelete ? 'secondary' : 'destructive'} disabled={busy}
            onClick={() => setConfirmDelete(!confirmDelete)}>{confirmDelete ? 'Keep check-in' : 'Delete check-in'}</Button>}
          {confirmDelete
            ? <Button variant="destructive" disabled={busy} onClick={() => void mutate('DELETE')}>Confirm deletion</Button>
            : <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save check-in'}</Button>}
        </div>
      </form>}
      {error && <p className="error" role="alert">{error}</p>}
      {error && record === undefined && <Button onClick={() => { setError(''); setReadAttempt(attempt => attempt + 1); }}>Retry</Button>}
    </div>
  </Modal>;
}
