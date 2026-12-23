import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from './ui/Button';
import { InlineError } from './ui/InlineError';
import { Modal } from './ui/Modal';

/// Confirms throwing the whole import away: nothing brings a discarded draft back.
export function ImportDiscardModal({ name, onClose, onDiscard }: { name: string; onClose: () => void; onDiscard: () => Promise<void> }) {
  const [discarding, setDiscarding] = useState(false);
  const [error, setError] = useState('');

  async function discard() {
    setDiscarding(true);
    setError('');
    try {
      await onDiscard();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not discard this draft. Try again.');
      setDiscarding(false);
    }
  }

  return (
    <Modal title="Discard this import?" onClose={() => { if (!discarding) onClose(); }}>
      <div className="modal-body">
        <p><strong>{name || 'This program'}</strong> and every change you made while reviewing it will be deleted. To get it back you would upload the JSON file again.</p>
        {error && <InlineError>{error}</InlineError>}
      </div>
      <div className="modal-actions">
        <Button variant="tertiary" disabled={discarding} onClick={onClose}>Keep reviewing</Button>
        <Button variant="destructive" disabled={discarding} aria-busy={discarding} onClick={() => void discard()}>
          <Trash2 size={15} />{discarding ? 'Discarding…' : 'Discard import'}
        </Button>
      </div>
    </Modal>
  );
}
