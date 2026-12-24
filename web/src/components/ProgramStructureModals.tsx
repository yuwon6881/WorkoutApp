import { Trash2 } from 'lucide-react';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Modal } from './ui/Modal';
import { AddWeekModal } from './AddWeekModal';
import { MoveDayModal } from './MoveDayModal';
import { blockTitle } from '../lib/blockNames';
import { isExerciseEmpty } from '../lib/programDraftWeeks';
import type { ProgramStructureEditor } from './useProgramStructureEditor';
import {InlineError} from './ui/InlineError';

/// Every confirmation the structure editor can raise. They are grouped so the outline itself stays
/// a layout, and each one names exactly what it removes before it removes it.
export function ProgramStructureModals({ structure }: { structure: ProgramStructureEditor }) {
  const {
    weeks, blocks, week, weekModalOpen, setWeekModalOpen, addWeek, selectedBlock,
    renameBlock, setRenameBlock, renameValue, setRenameValue, commitBlockName,
    deleteConfirmBlock, setDeleteConfirmBlock, deleteBlock,
    deleteConfirmDay, setDeleteConfirmDay, deleteDay,
    restConfirmDay, setRestConfirmDay, confirmRestConversion,
    deleteConfirmWeek, setDeleteConfirmWeek, deleteWeek, canAddWeekAfter,
    lastBlockWeek, weekFits, moveDay, setMoveDay, moveTargets, moveDayToWeek
  } = structure;

  if (!week) return null;
  const deletedDays = weeks.find(entry => entry.week === deleteConfirmWeek)?.days.length ?? 0;
  const duplicateName = (name: string, id: string) => blocks.some(block =>
    block.id !== id && block.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase());

  return <>
    <AddWeekModal
      open={weekModalOpen}
      onClose={() => setWeekModalOpen(false)}
      onAddWeek={addWeek}
      currentWeekNumber={week.week}
      lastWeekNumber={lastBlockWeek?.week ?? week.week}
      blockName={blockTitle(selectedBlock, week.block)}
      duplicateBlocked={!canAddWeekAfter(week) ? 'past' : !weekFits(week.days.length) ? 'full' : undefined}
      continueBlocked={!weekFits(lastBlockWeek?.days.length ?? 1)}
    />
    {moveDay !== null && <MoveDayModal
      dayName={week.days.find(entry => entry.lineId === moveDay)?.name || 'this day'}
      weeks={moveTargets(moveDay)}
      currentWeek={week.week}
      onClose={() => setMoveDay(null)}
      onMove={weekId => moveDayToWeek(moveDay, weekId)}
    />}
    {renameBlock && (
      <Modal title="Rename block" onClose={() => setRenameBlock(null)}>
        <div className="modal-body">
          <Field label="Block name" name="block-name" value={renameValue} autoFocus maxLength={80}
            onChange={event => setRenameValue(event.currentTarget.value)} />
          {duplicateName(renameValue, renameBlock.id)
            && <InlineError>Each block needs a different name.</InlineError>}
        </div>
        <div className="modal-actions">
          <Button variant="tertiary" onClick={() => setRenameBlock(null)}>Cancel</Button>
          <Button variant="primary"
            disabled={!renameValue.trim() || renameValue.trim().length > 80 || duplicateName(renameValue, renameBlock.id)}
            onClick={commitBlockName}>Save block name</Button>
        </div>
      </Modal>
    )}
    {deleteConfirmBlock !== null && (() => {
      const position = blocks.findIndex(entry => entry.id === deleteConfirmBlock);
      const block = blocks[position];
      const exercises = block?.weeks.flatMap(entry => entry.days).flatMap(day => day.exercises) ?? [];
      const realExercises = exercises.filter(e => !isExerciseEmpty(e));
      const exerciseCount = realExercises.length;
      return <Modal title="Delete this block?" onClose={() => setDeleteConfirmBlock(null)}>
        <div className="modal-body">
          <p>Delete <strong>{block ? blockTitle(position + 1, block.name) : 'this block'}</strong>, including {block?.weeks.length ?? 0} {(block?.weeks.length ?? 0) === 1 ? 'week' : 'weeks'}{exerciseCount > 0 ? `, its days, and ${exerciseCount} ${exerciseCount === 1 ? 'exercise' : 'exercises'}` : ' and its days'}?</p>
        </div>
        <div className="modal-actions">
          <Button variant="tertiary" onClick={() => setDeleteConfirmBlock(null)}>Keep block</Button>
          <Button variant="destructive" disabled={blocks.length <= 1} onClick={() => deleteBlock(deleteConfirmBlock)}><Trash2 size={15} />Delete block</Button>
        </div>
      </Modal>;
    })()}
    {deleteConfirmDay !== null && (() => {
      const day = week.days.find(entry => entry.lineId === deleteConfirmDay);
      return <Modal title="Delete this day?" onClose={() => setDeleteConfirmDay(null)}>
        <div className="modal-body">
          <p>Delete <strong>{day?.name || 'this day'}</strong>{day && day.exercises.length > 0 ? ` and its ${day.exercises.length} ${day.exercises.length === 1 ? 'exercise' : 'exercises'}` : ''} from Week {week.week}?</p>
        </div>
        <div className="modal-actions">
          <Button variant="tertiary" onClick={() => setDeleteConfirmDay(null)}>Keep day</Button>
          <Button variant="destructive" disabled={week.days.length <= 1} onClick={() => deleteDay(deleteConfirmDay)}><Trash2 size={15} />Delete day</Button>
        </div>
      </Modal>;
    })()}
    {restConfirmDay !== null && (
      <Modal title="Make this a rest day?" onClose={() => setRestConfirmDay(null)}>
        <div className="modal-body"><p>This clears the workout name, notes, and exercise prescriptions for this day.</p></div>
        <div className="modal-actions">
          <Button variant="tertiary" onClick={() => setRestConfirmDay(null)}>Keep workout</Button>
          <Button variant="destructive" onClick={confirmRestConversion}>Clear workout and make rest day</Button>
        </div>
      </Modal>
    )}
    {deleteConfirmWeek !== null && (
      <Modal title={`Delete Week ${deleteConfirmWeek}?`} onClose={() => setDeleteConfirmWeek(null)}>
        <div className="modal-body">
          <p>
            Its {deletedDays === 1 ? 'day and that day’s' : `${deletedDays} days and their`} exercises will be deleted.{deleteConfirmWeek < weeks.length ? ' The weeks after it move up by one.' : ''}
          </p>
        </div>
        <div className="modal-actions">
          <Button variant="tertiary" onClick={() => setDeleteConfirmWeek(null)}>Cancel</Button>
          <Button
            variant="destructive"
            onClick={() => {
              const target = deleteConfirmWeek;
              setDeleteConfirmWeek(null);
              deleteWeek(target);
            }}
          >
            <Trash2 size={15} /> Delete week
          </Button>
        </div>
      </Modal>
    )}
  </>;
}
