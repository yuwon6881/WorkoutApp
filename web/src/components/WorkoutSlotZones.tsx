import type { ReactNode } from 'react';
import { FileText, Pin, Plus } from 'lucide-react';
import { slotItemName, type SlotItem } from '../lib/activeSlot';
import { ActiveSlotEmpty } from './ActiveSlotEmpty';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import type { SlotDragState } from './useWorkoutSlotDrag';
import type { SlotConfirmation } from './useWorkoutSlotActions';

/// The active slot. Empty, it says so and how to fill it; with nothing saved yet it offers the two
/// ways to create a first workout instead. With exactly one workout or program in the library, one
/// tap makes that one active.
export function ActiveSlotDropZone({ carried, over, occupied, hasLibrary, onNewWorkout, onAddFromPdf, sole = null, children }: {
  /** The library card being dragged, wherever on the page it is. */
  carried: SlotItem | null;
  over: boolean;
  occupied: boolean;
  hasLibrary: boolean;
  onNewWorkout: () => void;
  onAddFromPdf: () => void;
  sole?: { item: SlotItem; busy: boolean; onActivate: () => void } | null;
  children: ReactNode;
}) {
  if (occupied) {
    return <div className={`active-slot-zone occupied ${over ? 'slot-zone-over' : ''}`} data-slot-zone="active">
      {children}
      {over && <p className="active-slot-replace" role="status">Drop to make this your active workout</p>}
    </div>;
  }

  if (!hasLibrary) {
    return <ActiveSlotEmpty title="Ready for your first workout" help="Build one, or add a program from a PDF." action={<>
      <Button variant="secondary" onClick={onAddFromPdf}><FileText size={15} />Add from a PDF</Button>
      <Button variant="primary" onClick={onNewWorkout}><Plus size={15} />Build a workout</Button>
    </>} />;
  }

  return <ActiveSlotEmpty title="Nothing active yet"
    help={<>Drag a workout up by its handle, or choose <strong>Make active</strong> in its menu.</>}
    offered={sole?.item} carried={carried} over={over}
    action={sole && <Button variant="primary" disabled={sole.busy} onClick={sole.onActivate}>
      <Pin size={15} />Make active<span className="sr-only">: {slotItemName(sole.item)}</span>
    </Button>} />;
}

/// The card following the pointer while it is dragged. It never takes pointer events, so the
/// zone beneath the pointer can always be found.
export function SlotDragGhost({ drag }: { drag: SlotDragState }) {
  return <div className={`slot-drag-ghost ${drag.returning ? 'returning' : ''}`} aria-hidden="true"
    style={{ width: Math.min(drag.width, 420), transform: `translate(${drag.x - Math.min(drag.offsetX, 400)}px, ${drag.y - drag.offsetY}px)` }}>
    <strong>{slotItemName(drag.item)}</strong>
    <span>{drag.item.kind === 'program' ? 'Program' : 'Workout'}</span>
  </div>;
}

export function SlotConfirmDialog({ confirmation, onCancel, onConfirm }: {
  confirmation: SlotConfirmation;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return <Modal title={confirmation.title} onClose={onCancel}>
    <div className="modal-body"><p>{confirmation.body}</p></div>
    <div className="modal-actions">
      <Button variant="tertiary" onClick={onCancel}>Cancel</Button>
      <Button variant="destructive" onClick={onConfirm}>{confirmation.action}</Button>
    </div>
  </Modal>;
}
