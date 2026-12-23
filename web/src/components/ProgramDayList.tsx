import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { ExerciseEditing } from '../lib/exerciseEditScope';
import { ArrowRightLeft, Copy, Dumbbell, GripVertical, Moon, Plus, Trash2 } from 'lucide-react';
import type { DraftWorkout, Exercise } from '../types';
import { Button } from './ui/Button';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { Modal } from './ui/Modal';
import { DayRow, DayDetailContent } from './ImportDayRow';
import { DayEditor } from './ImportDayEditor';
import { ReadOnlyDay } from './ReadOnlyDay';
import { useEdgeAutoScroll } from './useEdgeAutoScroll';
import { useDayBatchSave } from './useDayBatchSave';
import { useRepRangeMemory } from './useRepRangeMemory';
import { ExerciseBatchScopeModal } from './ExerciseBatchScopeModal';
import { dayTitle, isGenericDayTitle } from '../lib/dayTitle';
import type { ProgramStructureEditor } from './useProgramStructureEditor';
import './ProgramDayList.css';
import {InlineError} from './ui/InlineError';

export type SaveProblem = { message: string; busy: boolean; onRetry: () => void };

type DragState = { lineId: string; overIndex: number; side: 'before' | 'after' };

export function ProgramDayList({
  structure,
  exercises,
  openDay,
  setOpenDay,
  onDayChange,
  editing,
  onCustomExerciseCreated,
  restorableExerciseLineIds,
  onRestoreExercise,
  saveProblem,
  fullDayMenu = false,
  readOnly = false
}: {
  structure: ProgramStructureEditor;
  exercises: Exercise[];
  openDay: string | null;
  setOpenDay: (id: string | null) => void;
  onDayChange: (day: DraftWorkout) => Promise<void>;
  editing: Omit<ExerciseEditing, 'unsaved'>;
  onCustomExerciseCreated?: () => Promise<void>;
  restorableExerciseLineIds?: string[];
  onRestoreExercise?: (exerciseLineId: string) => Promise<void>;
  saveProblem?: SaveProblem;
  /// A review also corrects how the document was read: a day in the wrong week, or a rest day taken
  /// for a workout. Building a program needs neither.
  fullDayMenu?: boolean;
  readOnly?: boolean;
}) {
  const {
    week, canAddDay, duplicateDay, reorderDay, moveDayTo, setDeleteConfirmDay, addDay, isDayLocked, locks, weekSealed,
    weeks, setMoveDay, changeDayKind
  } = structure;
  const [drag, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const pointer = useRef<{ id: number; startY: number; lineId: string; index: number; active: boolean } | null>(null);
  const [selectedMuscle, setSelectedMuscle] = useState<string | null>(null);
  const [discardPrompt, setDiscardPrompt] = useState<string | null>(null);

  const getRepRangeMemory = useRepRangeMemory();

  const days = week?.days ?? [];
  const openDayData = openDay ? days.find(d => d.lineId === openDay) : null;
  // Edits no one has saved yet. They outlive the day dialog so closing it asks before discarding,
  // and with several held they are saved together, with one question about where they reach.
  const daySave = useDayBatchSave(openDayData?.exercises ?? [], editing);
  const { unsaved } = daySave;

  const setDrag = useCallback((next: DragState | null) => {
    dragRef.current = next;
    setDragState(next);
  }, []);

  // A long week does not fit one screen, so holding a dragged day near an edge scrolls the page.
  const { update: updateEdgeScroll, stop: stopEdgeScroll } = useEdgeAutoScroll();

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = pointer.current;
    if (!current || current.id !== event.pointerId) return;
    if (!current.active) {
      if (Math.abs(event.clientY - current.startY) < 6) return;
      current.active = true;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is unavailable for synthetic pointers; the drag still tracks movement.
      }
      setDrag({ lineId: current.lineId, overIndex: current.index, side: 'before' });
    }
    event.preventDefault();
    updateEdgeScroll(event.clientY);
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-day-index]');
    const raw = target?.dataset.dayIndex;
    if (!target || raw == null) return;
    const index = Number(raw);
    if (Number.isNaN(index)) return;
    const rect = target.getBoundingClientRect();
    const side: 'before' | 'after' = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    const state = dragRef.current;
    if (!state || (state.overIndex === index && state.side === side)) return;
    setDrag({ ...state, overIndex: index, side });
  }, [setDrag, updateEdgeScroll]);

  const endPointer = useCallback((event: ReactPointerEvent<HTMLButtonElement>, commit: boolean) => {
    const current = pointer.current;
    const state = dragRef.current;
    pointer.current = null;
    stopEdgeScroll();
    if (!current || current.id !== event.pointerId) return;
    setDrag(null);
    if (!commit || !current.active || !state) return;
    const from = days.findIndex(day => day.lineId === state.lineId);
    if (from < 0) return;
    let insertAt = state.side === 'before' ? state.overIndex : state.overIndex + 1;
    if (from < insertAt) insertAt -= 1;
    moveDayTo(state.lineId, insertAt);
  }, [days, moveDayTo, setDrag]);

  const lastScrollTop = useRef<number>(0);

  const closeModal = useCallback(() => {
    // The day's name and links are saved when their field is left, which Escape and Back never do.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (unsaved.size > 0 && openDay) {
      const modalBody = document.querySelector('.day-detail-modal-body');
      if (modalBody) {
        lastScrollTop.current = modalBody.scrollTop;
      }
      setDiscardPrompt(openDay);
      return;
    }
    setOpenDay(null);
    setSelectedMuscle(null);
  }, [openDay, setOpenDay, unsaved]);

  // The day dialog never closed, so keeping on editing returns to exactly where the lifter was.
  const handleKeepEditing = useCallback(() => {
    setDiscardPrompt(null);
    requestAnimationFrame(() => {
      const modalBody = document.querySelector('.day-detail-modal-body');
      if (modalBody) modalBody.scrollTop = lastScrollTop.current;
    });
  }, []);

  const handleDiscardChanges = useCallback(() => {
    unsaved.clear();
    setDiscardPrompt(null);
    setOpenDay(null);
    setSelectedMuscle(null);
  }, [setOpenDay, unsaved]);

  if (!week) return null;

  const openDayIndex = openDayData ? days.indexOf(openDayData) : -1;
  const openDayTitle = openDayData ? dayTitle(openDayData.name, openDayIndex + 1) : '';
  const modalTitle = openDayData
    ? `Day ${openDayIndex + 1}${isGenericDayTitle(openDayTitle) ? '' : ` · ${openDayTitle}`}`
    : '';

  return <>
    <div className="import-week-days pdl-week-days" role="tabpanel" aria-label={`Week ${week.week}`}>
      {days.map((day, dayIndex) => {
        const dropSide = drag && drag.lineId !== day.lineId && drag.overIndex === dayIndex ? drag.side : null;
        const locked = isDayLocked(day.lineId);
        const pinned = locks.pinnedDayIds.has(day.lineId);
        const fixed = readOnly || locked || weekSealed(week);
        return <div
          key={day.lineId}
          className={`program-day-entry pdl-day-entry ${day.isRestDay ? 'pdl-entry-rest' : ''}`}
          data-day-index={dayIndex}
          data-dragging={drag?.lineId === day.lineId ? 'true' : undefined}
          data-drop={dropSide ?? undefined}
        >
          <DayRow
            day={day}
            index={dayIndex}
            onOpen={() => setOpenDay(day.lineId)}
            exercises={exercises}
            lockLabel={locked ? locks.labels.get(day.lineId) ?? 'Past' : undefined}
            handle={fixed ? undefined : <Button
              presentation="plain"
              className="program-day-handle pdl-day-handle"
              aria-label={`Reorder ${day.name || `Day ${dayIndex + 1}`}, day ${dayIndex + 1} of ${days.length}. Press the up or down arrow key to move it.`}
              disabled={days.length <= 1}
              onKeyDown={event => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                event.preventDefault();
                reorderDay(day.lineId, event.key === 'ArrowUp' ? -1 : 1);
              }}
              onPointerDown={event => {
                if (event.pointerType === 'mouse' && event.button !== 0) return;
                if (days.length <= 1) return;
                pointer.current = { id: event.pointerId, startY: event.clientY, lineId: day.lineId, index: dayIndex, active: false };
              }}
              onPointerMove={handlePointerMove}
              onPointerUp={event => endPointer(event, true)}
              onPointerCancel={event => endPointer(event, false)}
            >
              <GripVertical size={16} />
            </Button>}
            menu={fixed ? undefined : <MenuButton label={`Actions for ${day.name || `Day ${dayIndex + 1}`}`} triggerClassName="program-day-menu-trigger pdl-day-menu-trigger" portal>
              <MenuItem disabled={!canAddDay} onClick={() => duplicateDay(day.lineId)}>
                <Copy size={14} />Duplicate day
              </MenuItem>
              {fullDayMenu && weeks.length > 1 && <MenuItem disabled={days.length <= 1 || pinned} onClick={() => setMoveDay(day.lineId)}>
                <ArrowRightLeft size={14} />Move to another week
              </MenuItem>}
              {fullDayMenu && <MenuItem disabled={pinned} onClick={() => changeDayKind(day)}>
                {day.isRestDay ? <><Dumbbell size={14} />Make it a workout</> : <><Moon size={14} />Make it a rest day</>}
              </MenuItem>}
              <MenuItem destructive disabled={days.length <= 1 || pinned} onClick={() => setDeleteConfirmDay(day.lineId)}>
                <Trash2 size={14} />{pinned ? 'Delete day (workout open)' : 'Delete day'}
              </MenuItem>
            </MenuButton>}
          />
        </div>;
      })}
    </div>
    {!readOnly && !weekSealed(week) && <div className="program-day-add-actions pdl-add-actions">
      <div className="program-day-add-buttons pdl-add-buttons">
        <Button variant="secondary" className="pdl-add-btn" aria-label="Add workout day" disabled={!canAddDay} onClick={() => addDay(false)}>
          <Plus size={15} />Workout day
        </Button>
        <Button variant="secondary" className="pdl-add-btn" aria-label="Add rest day" disabled={!canAddDay} onClick={() => addDay(true)}>
          <Plus size={15} />Rest day
        </Button>
      </div>
    </div>}

    {discardPrompt && (
      <Modal title="Discard unsaved changes?" onClose={handleKeepEditing}>
        <div className="modal-body">
          <p>{unsaved.size === 1 ? 'An exercise on this day has' : `${unsaved.size} exercises have`} changes that were not saved.</p>
        </div>
        <div className="modal-actions">
          <Button variant="destructive" onClick={handleDiscardChanges}>Discard changes</Button>
          {daySave.unsavedCount > 0 && <Button variant="secondary" onClick={() => { setDiscardPrompt(null); daySave.requestSave(); }}>
            Save changes
          </Button>}
          <Button variant="primary" onClick={handleKeepEditing}>Keep editing</Button>
        </div>
      </Modal>
    )}

    {daySave.review && <ExerciseBatchScopeModal pending={daySave.review} busy={daySave.saving} error={daySave.error}
      onConfirm={daySave.confirmReview} onCancel={daySave.cancelReview} />}

    {openDayData && !openDayData.isRestDay && (
      <Modal title={modalTitle} wide onClose={closeModal} className={`day-detail-modal ${readOnly || isDayLocked(openDayData.lineId) ? '' : 'import-day-modal'}`}>
        <div className="modal-body day-detail-modal-body draft-day" data-import-day={openDayData.lineId}>
          {readOnly || isDayLocked(openDayData.lineId)
            ? <ReadOnlyDay day={openDayData} exercises={exercises} selectedMuscle={selectedMuscle} onMuscleSelect={setSelectedMuscle} />
            : <DayDetailContent
            day={openDayData}
            exercises={exercises}
            onChange={onDayChange}
            editing={{ ...editing, unsaved }}
            onCustomExerciseCreated={onCustomExerciseCreated}
            restorableExerciseLineIds={restorableExerciseLineIds}
            onRestoreExercise={onRestoreExercise}
            DayEditorComponent={DayEditor}
            getRepRangeMemory={getRepRangeMemory}
            selectedMuscle={selectedMuscle}
            onMuscleSelect={setSelectedMuscle}
          />}
        </div>
        <div className={`modal-actions ${daySave.unsavedCount > 0 || saveProblem ? '' : 'dismiss-only'}`.trim()}>
          {daySave.error && !daySave.review && <InlineError>{daySave.error}</InlineError>}
          {saveProblem && !daySave.error && <InlineError className="pdl-save-problem">{saveProblem.message}</InlineError>}
          {saveProblem && !daySave.error && daySave.unsavedCount === 0 && <Button variant="secondary" disabled={saveProblem.busy} onClick={saveProblem.onRetry}>Retry save</Button>}
          {/* Edits are held until this one save, so it leads while anything is unsaved. */}
          <Button variant={daySave.unsavedCount > 0 ? 'secondary' : 'primary'} onClick={closeModal}>Done</Button>
          {daySave.unsavedCount > 0 && <Button variant="primary" disabled={daySave.saving} onClick={daySave.requestSave}>
            {daySave.saving ? 'Saving…' : 'Save changes'}
          </Button>}
        </div>
      </Modal>
    )}
  </>;
}
