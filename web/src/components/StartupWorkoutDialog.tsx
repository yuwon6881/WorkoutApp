import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { CardFeedback } from './ui/CardFeedback';
import { LiftLoader } from './ui/LiftLoader';
import { Modal } from './ui/Modal';

/// A server that was asleep takes this long or more to answer.
const WAKING_MS = 5000;

/// Start tapped for a workout with no copy on this device before the launch read answers: the wait shows
/// here, after the tap, instead of holding the Overview. A saved copy never waits (app/useWorkoutPreview.ts).
export default function StartupWorkoutDialog({ loading, onRetry, onClose }: {
  loading: boolean; onRetry: () => void; onClose: () => void;
}) {
  const [waking, setWaking] = useState(false);
  useEffect(() => {
    setWaking(false);
    if (!loading) return;
    const timer = setTimeout(() => setWaking(true), WAKING_MS);
    return () => clearTimeout(timer);
  }, [loading]);

  return <Modal title="Start workout" onClose={onClose}>
    <div className="modal-body">
      {loading ? <div className="empty-message connecting-message" role="status">
        <LiftLoader size="lg" />
        <h3>Connecting to load your workout…</h3>
        <p>{waking ? 'The server was asleep and is waking up.' : 'Your workout opens here as soon as the server answers.'}</p>
      </div> : <CardFeedback tone="info" icon={WifiOff} title="Could not load your workout"
        message="Connect to load this workout on this device." action={{ label: 'Retry', onClick: onRetry }} />}
    </div>
  </Modal>;
}
