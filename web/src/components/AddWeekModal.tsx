import { Copy, Layers, Plus } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';

export type AddWeekMode = 'duplicate-current' | 'copy-block' | 'empty';

export function AddWeekModal({ open, onClose, onAddWeek, currentWeekNumber, lastWeekNumber, blockName, duplicateBlocked, continueBlocked = false }: {
  open: boolean;
  onClose: () => void;
  onAddWeek: (mode: AddWeekMode) => void;
  currentWeekNumber: number;
  /// The last week of the shown block, which a new week continues from.
  lastWeekNumber: number;
  blockName: string;
  /// Why the shown week cannot be copied: it is already past, or its days would not fit the program.
  duplicateBlocked?: 'past' | 'full';
  continueBlocked?: boolean;
}) {
  if (!open) return null;
  const full = 'There is no room for that many more days. A program holds up to 400.';

  return (
    <Modal title="Add a week" onClose={onClose}>
      <div className="modal-body week-create-options">
        <p>The new week goes in <strong>{blockName || 'this block'}</strong>. You can change its days afterwards.</p>

        <Button variant="secondary" className="week-create-option" disabled={!!duplicateBlocked} onClick={() => onAddWeek('duplicate-current')}>
          <Copy size={18} />
          <span>
            <strong>Duplicate Week {currentWeekNumber}</strong>
            <small>{duplicateBlocked === 'past' ? `Week ${currentWeekNumber} is already past. Open a later week to copy it.`
              : duplicateBlocked === 'full' ? full
                : `Same days, exercises and sets, placed right after Week ${currentWeekNumber}.`}</small>
          </span>
        </Button>

        {/* On the block's last week this would be the same as duplicating it. */}
        {lastWeekNumber !== currentWeekNumber && (
          <Button variant="secondary" className="week-create-option" disabled={continueBlocked} onClick={() => onAddWeek('copy-block')}>
            <Layers size={18} />
            <span>
              <strong>Copy Week {lastWeekNumber} to the end</strong>
              <small>{continueBlocked ? full : `Continues the block from its last week, Week ${lastWeekNumber}.`}</small>
            </span>
          </Button>
        )}

        <Button variant="secondary" className="week-create-option" onClick={() => onAddWeek('empty')}>
          <Plus size={18} />
          <span>
            <strong>Start empty</strong>
            <small>One new day at the end of the block, for you to fill in.</small>
          </span>
        </Button>
      </div>
    </Modal>
  );
}
