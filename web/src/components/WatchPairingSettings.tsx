import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Watch } from 'lucide-react';
import { api } from '../lib/api';
import type { WatchDevice } from '../types';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { Field } from './ui/Field';
import { LiftLoader } from './ui/LiftLoader';
import { useHoldUpdate } from '../lib/updateHold';
import { formatPairingCode, isCompletePairingCode } from '../lib/watchPairingCode';
import './WatchPairingSettings.css';

export function WatchPairingSettings({ accountId, notify }: { accountId: string; notify: (message: string) => void }) {
  /** Null until the first answer: not knowing yet is not the same as having no watch. */
  const [devices, setDevices] = useState<WatchDevice[] | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      setDevices(await api.watchDevices());
      setError('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not load connected watches.');
    }
  }, []);

  useEffect(() => { void reload(); }, [accountId, reload]);
  useHoldUpdate(code !== '');

  async function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const device = await api.approveWatchPairing(code);
      setCode('');
      await reload();
      notify(`${device.deviceName} is connected to WorkoutApp.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not connect this watch.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(device: WatchDevice) {
    setBusy(true);
    setError('');
    try {
      await api.revokeWatchDevice(device.id);
      // Gone whatever the read that follows says; still listed, it would offer to be disconnected again.
      setDevices(current => current && current.filter(item => item.id !== device.id));
      await reload();
      notify(`${device.deviceName} was disconnected.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not disconnect this watch.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="watch-pairing">
      <form className="watch-pairing-form" onSubmit={event => void approve(event)}>
        <div className="watch-pairing-inputs">
          <Field label="Watch pairing code" name="watch-pairing-code" value={code} autoComplete="off"
            autoCapitalize="characters" spellCheck={false} placeholder="ABCD-EFGH" aria-describedby="watch-pairing-help"
            onChange={event => setCode(formatPairingCode(event.target.value))} />
          <Button type="submit" variant="primary" disabled={busy || !isCompletePairingCode(code)}>
            {busy && <LiftLoader size="sm" />}{busy ? 'Connecting…' : 'Connect watch'}
          </Button>
        </div>
        <p id="watch-pairing-help" className="watch-pairing-help">
          Open Workout on your watch to see its 8-character code. Each code lasts 5 minutes.
        </p>
      </form>
      {error && <CardFeedback className="watch-pairing-error" message={error} />}
      {devices && devices.length > 0 && <ul className="watch-device-list" aria-label="Connected Wear OS devices">
        {devices.map(device => (
          <li className="watch-device-row" key={device.id}>
            <span className="watch-device-icon" aria-hidden="true"><Watch size={18} /></span>
            <div>
              <strong>{device.deviceName}</strong>
              <span>Connected · Active</span>
            </div>
            <Button variant="destructive" disabled={busy} onClick={() => void revoke(device)}>Disconnect</Button>
          </li>
        ))}
      </ul>}
      {devices?.length === 0 && !error && (
        <p className="watch-device-empty"><Watch size={16} aria-hidden="true" /> No watches connected yet.</p>
      )}
    </div>
  );
}
