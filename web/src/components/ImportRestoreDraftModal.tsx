import { useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import './ImportRestoreDraftModal.css';
import {InlineError} from './ui/InlineError';

/// Confirms throwing away every manual change and returning the draft to the first extraction.
export function ImportRestoreDraftModal({ onClose, onRestore }: {
  onClose: () => void;
  onRestore: () => Promise<void>;
}) {
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function restore() {
    setRestoring(true);
    setError(null);
    try {
      await onRestore();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not restore default draft.');
    } finally {
      setRestoring(false);
    }
  }

  return (
    <Modal title="Restore default draft" onClose={() => !restoring && onClose()}>
      <div className="modal-body irev-modal-body" aria-busy={restoring}>
        <p className="irev-modal-consequence">
          Put the whole program back to how it was first imported?
        </p>
        <p className="muted irev-modal-secondary">
          Every change you made since then will be lost.
        </p>
        {error && <InlineError className="irev-modal-error">{error}</InlineError>}
      </div>
      <div className="modal-actions irev-modal-actions">
        <Button variant="secondary" className="irev-modal-btn" disabled={restoring} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" className="irev-modal-btn" disabled={restoring} aria-busy={restoring} onClick={() => void restore()}>
          {restoring ? <Loader2 size={15} className="spin" /> : <RotateCcw size={15} />}
          {restoring ? 'Restoring…' : 'Restore default draft'}
        </Button>
      </div>
    </Modal>
  );
}
