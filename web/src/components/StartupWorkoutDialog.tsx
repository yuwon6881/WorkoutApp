import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { LiftLoader } from './ui/LiftLoader';
import { Modal } from './ui/Modal';

const SLOW_LAUNCH_MS = 4000;

/// Start tapped before the launch read answers: the wait shows here, after the tap, instead of
/// holding the Overview. The plan opens as soon as the server confirms which workout is next.
export default function StartupWorkoutDialog({ loading, onRetry, onClose, onUseSavedCopy }: {
  loading: boolean; onRetry: () => void; onClose: () => void; onUseSavedCopy?: () => void;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading || !onUseSavedCopy) { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), SLOW_LAUNCH_MS);
    return () => clearTimeout(timer);
  }, [loading, onUseSavedCopy]);

  return <Modal title="Start workout" onClose={onClose}>
    <div className="modal-body">
      {loading ? <div className="empty-message" role="status">
        <LiftLoader size="md" />
        <h3>Connecting to load your workout…</h3>
        <p>Your next workout opens here as soon as the server answers.</p>
        {slow && onUseSavedCopy && <Button variant="secondary" onClick={onUseSavedCopy}>Use saved copy</Button>}
      </div> : <CardFeedback tone="info" icon={WifiOff} title="Could not load your workout"
        message="Connect to load your next workout on this device." action={{ label: 'Retry', onClick: onRetry }} />}
    </div>
  </Modal>;
}
