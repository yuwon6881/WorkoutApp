import { Wifi } from 'lucide-react';
import { CardFeedback } from './ui/CardFeedback';
import { Modal } from './ui/Modal';

/// Start tapped before the launch read answers: the wait shows here, after the tap, instead of
/// holding the Overview. The plan opens as soon as the server confirms which workout is next.
export default function StartupWorkoutDialog({ loading, onRetry, onClose }: {
  loading: boolean; onRetry: () => void; onClose: () => void;
}) {
  return <Modal title="Start workout" onClose={onClose}>
    <div className="modal-body">
      {loading ? <div className="empty-message" role="status">
        <Wifi aria-hidden="true" />
        <h3>Connecting to load your workout…</h3>
        <p>Your next workout opens here as soon as the server answers.</p>
      </div> : <CardFeedback title="Could not load your workout"
        message="Connect to load your next workout on this device." action={{ label: 'Retry', onClick: onRetry }} />}
    </div>
  </Modal>;
}
