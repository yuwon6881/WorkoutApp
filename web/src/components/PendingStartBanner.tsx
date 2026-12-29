import { useState } from 'react';
import { Check, ClipboardCopy, CloudOff, Download, RefreshCw } from 'lucide-react';
import type { Session, Unit } from '../types';
import { downloadWorkoutLog, formatWorkoutLogText } from '../lib/workoutExport';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { LiftLoader } from './ui/LiftLoader';

/// Shown when an offline-started workout cannot register with the server:
/// - 410 (expired): offers copying or downloading the logged sets before discarding.
/// - 409 / other failures: offers an explicit Retry sync once the blocker clears.
export function PendingStartBanner({
  session,
  unit,
  status,
  message,
  online,
  busy,
  onRetry
}: {
  session: Session;
  unit: Unit;
  status?: number;
  message: string;
  online: boolean;
  busy: boolean;
  onRetry: () => void;
}) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [downloadNote, setDownloadNote] = useState('');
  const expired = status === 410;
  const exportText = copyState === 'manual' ? formatWorkoutLogText(session, unit) : '';

  async function copyLog() {
    setDownloadNote('');
    const text = formatWorkoutLogText(session, unit);
    try {
      await navigator.clipboard.writeText(text);
      setCopyState('copied');
    } catch {
      setCopyState('manual');
    }
  }

  function saveLogFile() {
    setDownloadNote(downloadWorkoutLog(session, unit) ? 'Workout log downloaded.' : 'Could not download on this browser. Use Copy log instead.');
  }

  return (
    <CardFeedback
      tone={expired ? 'error' : 'warning'}
      icon={CloudOff}
      className="workout-recovery-conflict pending-start-banner"
      title={expired ? 'Saved workout expired' : 'Workout not synced'}
      message={message || 'This saved workout could not sync.'}
      actions={<>
        {!expired && (
          <Button variant="primary" disabled={busy || !online} onClick={onRetry}>
            {busy ? <LiftLoader size="sm" /> : <RefreshCw size={15} aria-hidden="true" />}Retry sync
          </Button>
        )}
        <Button variant="secondary" disabled={busy} onClick={() => void copyLog()}>
          {copyState === 'copied' ? <Check size={15} aria-hidden="true" /> : <ClipboardCopy size={15} aria-hidden="true" />}
          {copyState === 'copied' ? 'Copied' : 'Copy log'}
        </Button>
        {expired && (
          <Button variant="secondary" disabled={busy} onClick={saveLogFile}>
            <Download size={15} aria-hidden="true" />Download log
          </Button>
        )}
      </>}>
        {copyState === 'copied' && <p className="pending-start-note" role="status">Workout log copied to your clipboard.</p>}
        {downloadNote && <p className="pending-start-note" role="status">{downloadNote}</p>}
        {copyState === 'manual' && (
          <textarea
            className="input pending-start-export"
            readOnly
            rows={5}
            aria-label="Workout log text"
            value={exportText}
            onFocus={event => event.currentTarget.select()}
          />
        )}
    </CardFeedback>
  );
}
