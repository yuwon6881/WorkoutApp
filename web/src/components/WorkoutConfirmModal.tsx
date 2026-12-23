import type { Session, Unit } from '../types';
import { duration, showVolume } from '../lib/training';
import { Button } from './ui/Button';
import { FigureRow, type FigureItem } from './ui/Figure';
import { Modal } from './ui/Modal';
import { FinishPlanChoice } from './FinishPlanChoice';
import type { FinishPlanUpdate } from './useFinishPlanUpdate';

export function WorkoutConfirmModal({
  confirm,
  session,
  unit,
  done,
  unlogged,
  busy,
  discardDisabled = false,
  planUpdate,
  unplanned,
  restoreIncludesRemovedExercises,
  onClose,
  onFinish,
  onRequestDiscard,
  onDiscard,
  onRestore
}: {
  confirm: 'finish' | 'discard' | 'restore';
  session: Session;
  unit: Unit;
  done: number;
  /** Working sets planned but not logged; they are left out of the saved workout. */
  unlogged: number;
  busy: boolean;
  discardDisabled?: boolean;
  /** The offer to carry this workout's plan changes into its program, when finishing. */
  planUpdate: FinishPlanUpdate;
  unplanned: boolean;
  restoreIncludesRemovedExercises?: boolean;
  onClose: () => void;
  onFinish: () => void;
  onRequestDiscard: () => void;
  onDiscard: () => void;
  onRestore: () => void;
}) {
  if (confirm === 'restore') return (
    <Modal title="Restore program defaults?" onClose={onClose}>
      <div className="modal-body">
        <p>Exercises, sets and set types go back to the program. Sets you have logged are kept.</p>
        {restoreIncludesRemovedExercises === false && <p className="muted">This workout started before complete default snapshots were available. Removed exercises cannot be recovered; remaining exercises return to their saved defaults.</p>}
      </div>
      <div className="modal-actions">
        <Button onClick={onClose}>Keep changes</Button>
        <Button variant="primary" disabled={busy} onClick={onRestore}>Restore defaults</Button>
      </div>
    </Modal>
  );
  const sets = (count: number) => count === 1 ? 'set' : 'sets';
  // What has been done so far, in the figures the finished workout will show. A volume the server has
  // not worked out yet is left out rather than shown as nothing lifted.
  const figures: FigureItem[] = [
    { label: 'Duration', value: `${duration(session)} min` },
    { label: done === 1 ? 'Working set' : 'Working sets', value: String(done) },
    ...(session.volumeKg ? [{ label: 'Volume', value: showVolume(session.volumeKg, unit) }] : [])
  ];
  return (
    <Modal
      title={confirm === 'finish' ? (unplanned ? 'Save this workout?' : 'Finish your workout?') : 'Discard this workout?'}
      onClose={onClose}
    >
      <div className="modal-body workout-confirm-body">
        {(confirm === 'finish' || done > 0) && <FigureRow items={figures} />}
        <p>{confirm === 'finish'
          ? unlogged > 0 ? `${unlogged} unlogged ${sets(unlogged)} will be left out.` : 'Every planned set is logged.'
          : `${done > 0 ? `Your ${done} logged ${sets(done)} will be removed.` : 'Nothing is logged yet.'} Your completed history stays as it is.`}</p>
        {confirm === 'finish' && (unplanned
          ? <p>Logged sets go into your exercise history. Your programs stay unchanged.</p>
          : <FinishPlanChoice update={planUpdate} disabled={busy} />)}
      </div>
      <div className="modal-actions">
        <Button onClick={onClose}>Keep training</Button>
        {confirm === 'finish' && unplanned && <Button disabled={busy || discardDisabled} onClick={onRequestDiscard}>Discard instead</Button>}
        <Button
          variant={confirm === 'finish' ? 'primary' : 'destructive'}
          disabled={busy || (confirm === 'finish' ? planUpdate.status === 'loading' : discardDisabled)}
          onClick={confirm === 'finish' ? onFinish : onDiscard}
        >
          {confirm === 'finish' ? 'Save workout' : 'Discard workout'}
        </Button>
      </div>
    </Modal>
  );
}
