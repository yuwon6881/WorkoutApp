import type { MergeCollision, MergeSide } from '../lib/importDraftMerge';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import './ImportConflictModal.css';

const SHOWN = 6;

/// Asks which version wins where this device and another changed the same thing. Everything they
/// changed separately has already been combined, so this only ever lists the overlap.
export function ImportConflictModal({ collisions, onChoose, onClose }: {
  collisions: MergeCollision[];
  onChoose: (side: MergeSide) => void;
  onClose: () => void;
}) {
  const hidden = collisions.length - SHOWN;
  return (
    <Modal title="Changed on two devices" onClose={onClose}>
      <div className="modal-body">
        <p>Another device saved this import while you were editing it, and both of you changed:</p>
        <ul className="icf-list">
          {collisions.slice(0, SHOWN).map(item => <li key={item.key}>{item.label}</li>)}
          {hidden > 0 && <li className="muted">and {hidden} more</li>}
        </ul>
        <p className="muted">Choose whose version to keep for {collisions.length === 1 ? 'it' : 'these'}. All other changes from both devices are kept.</p>
      </div>
      <div className="modal-actions">
        <Button variant="secondary" onClick={() => onChoose('theirs')}>Use the other device&apos;s</Button>
        <Button variant="primary" onClick={() => onChoose('mine')}>Keep mine</Button>
      </div>
    </Modal>
  );
}
