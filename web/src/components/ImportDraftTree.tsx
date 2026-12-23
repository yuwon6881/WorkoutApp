import { forwardRef, useCallback, useImperativeHandle, useMemo } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import type { DraftWorkout, Exercise, ImportDraft } from '../types';
import { previewReach, type ExerciseEditing } from '../lib/exerciseEditScope';
import { applyExerciseEdits } from '../lib/exerciseBatchEdit';
import { hasFinePointer } from '../lib/inputModality';
import { scrollBehavior } from '../lib/motion';
import { revealInScroller } from '../lib/revealInList';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { ProgramStructureBar } from './ProgramStructureBar';
import { ProgramStructureModals } from './ProgramStructureModals';
import { ProgramDayList, type SaveProblem } from './ProgramDayList';
import { useProgramStructureEditor } from './useProgramStructureEditor';
import './ProgramBuilder.css';
import './ProgramTimeline.css';
import './ProgramStructureBar.css';

import type { ImportIssueTarget } from '../lib/importAttentionRows';
import type { ProgramEditLocks } from '../lib/programEditLocks';
export type { ImportIssueTarget };

export type DraftOutlineHandle = {
  focusIssue: (target: ImportIssueTarget) => void;
};

export const DraftOutline = forwardRef<DraftOutlineHandle, {
  draft: ImportDraft;
  expandedDay: string | null;
  setExpandedDay: (id: string | null) => void;
  exercises: Exercise[];
  onDayChange: (day: DraftWorkout) => Promise<void>;
  onDraftChange: (draft: ImportDraft) => Promise<void>;
  onExerciseChange?: (draft: ImportDraft) => Promise<void>;
  onCustomExerciseCreated?: () => Promise<void>;
  restorableExerciseLineIds?: string[];
  onRestoreExercise?: (exerciseLineId: string) => Promise<void>;
  canRestoreDraft?: boolean;
  editorMode?: 'import' | 'custom';
  actionLabel?: string;
  editableProgramName?: boolean;
  onProgramNameChange?: (name: string) => void;
  actionHint?: string;
  /// When the review is what blocks the action, the action slot offers the way into it instead of a disabled button.
  blockedAction?: { label: string; onClick: () => void };
  acceptable?: boolean;
  busy?: boolean;
  onRestoreDraft?: () => void;
  onDiscardDraft?: () => void;
  onAcceptProgram?: () => void;
  /// An edit that did not save, shown in the open day as well: the page's own message is behind it.
  saveProblem?: SaveProblem;
  readOnly?: boolean;
  /// Past weeks and days of an activated program: shown, but never changed.
  locks?: ProgramEditLocks;
}>(function DraftOutline({
  draft,
  expandedDay,
  setExpandedDay,
  exercises,
  onDayChange,
  onDraftChange,
  onExerciseChange,
  onCustomExerciseCreated,
  restorableExerciseLineIds,
  onRestoreExercise,
  canRestoreDraft,
  editorMode = 'import',
  actionLabel = 'Accept and create program',
  editableProgramName,
  onProgramNameChange,
  actionHint,
  blockedAction,
  acceptable,
  busy,
  onRestoreDraft,
  onDiscardDraft,
  onAcceptProgram,
  saveProblem,
  readOnly = false,
  locks
}, ref) {
  const structure = useProgramStructureEditor({ draft, onDraftChange, onDayChange, locks });
  const { normalizedDraft, weeks, week, setSelectedWeek } = structure;

  const focusIssue = useCallback((target: ImportIssueTarget) => {
    const day = draft.workouts.find(candidate => candidate.lineId === target.workoutLineId)
      ?? draft.workouts.find(candidate => candidate.exercises.some(exercise => exercise.lineId === target.exerciseLineId))
      ?? (target.sourcePage == null ? undefined : draft.workouts.find(candidate => candidate.sourcePage === target.sourcePage
        || candidate.exercises.some(exercise => exercise.sourcePage === target.sourcePage
          || exercise.sets.some(set => set.sourcePage === target.sourcePage))))
      ?? draft.workouts.find(candidate => !candidate.isRestDay)
      ?? draft.workouts[0];
    if (!day) return;
    const displayWeek = weeks.find(entry => entry.sourceWeek === day.week)?.week ?? day.week;
    setSelectedWeek(displayWeek);
    // Its week or its place in the week is changed on the day's row, not inside the day.
    const onRow = target.targetField === 'week' || target.targetField === 'day';
    setExpandedDay(onRow || day.isRestDay ? null : day.lineId);

    const reveal = () => {
      let attempts = 0;
      let scrolled = false;
      const tryFocus = () => {
        const modalNode = document.querySelector<HTMLElement>(`[data-import-day="${day.lineId}"].day-detail-modal-body`);
        const rowNode = [...document.querySelectorAll<HTMLElement>('[data-import-day]')]
          .find(node => node.dataset.importDay === day.lineId);
        const dayNode = modalNode ?? rowNode;
        if (!dayNode) {
          if (++attempts < 30) window.setTimeout(tryFocus, 20);
          return;
        }
        const weekNode = [...document.querySelectorAll<HTMLElement>('[data-import-week-chip]')]
          .find(node => node.dataset.importWeekChip === String(displayWeek));
        const exerciseNode = target.exerciseLineId
          ? (document.querySelector<HTMLElement>(`[data-import-exercise="${target.exerciseLineId}"]`)
            ?? dayNode.querySelector<HTMLElement>(`[data-import-exercise="${target.exerciseLineId}"]`))
          : null;
        if (target.exerciseLineId && !exerciseNode) {
          if (++attempts < 30) window.setTimeout(tryFocus, 20);
          return;
        }
        // A folded exercise holds none of the fields an issue can point at, so it is opened first.
        const folded = exerciseNode?.querySelector<HTMLElement>('.exercise-fold[aria-expanded="false"]');
        if (folded && ++attempts < 30) {
          folded.click();
          window.setTimeout(tryFocus, 20);
          return;
        }
        const scope = exerciseNode ?? dayNode;
        let destination: HTMLElement;
        let highlight: HTMLElement;
        let control: HTMLElement | null = null;

        if (target.targetField === 'day') {
          destination = dayNode;
          highlight = dayNode;
          control = dayNode.querySelector<HTMLElement>('.pdl-day-menu-trigger');
        } else if (target.targetField === 'week') {
          destination = weekNode ?? scope;
          highlight = weekNode ?? dayNode;
          control = weekNode ?? null;
        } else if (target.targetField) {
          const matchingFields = [...scope.querySelectorAll<HTMLElement>('[data-import-field]')]
            .filter(node => node.dataset.importField === target.targetField && node.getClientRects().length > 0);
          const field = (target.setIndex != null
            ? matchingFields.find(node => node.dataset.importSetIndex === String(target.setIndex) || node.querySelector(`[data-import-set-index="${target.setIndex}"]`))
            : null) ?? matchingFields[0];
          if (!field) {
            if (++attempts < 30) {
              window.setTimeout(tryFocus, 20);
              return;
            }
            destination = exerciseNode ?? dayNode;
            highlight = exerciseNode ?? dayNode;
            control = exerciseNode ?? dayNode;
          } else {
            if (field instanceof HTMLDetailsElement) field.open = true;
            control = field.matches('input,button,textarea,[tabindex]')
              ? field
              : field.querySelector<HTMLElement>('input,button,textarea,[tabindex]');
            destination = field;
            highlight = target.targetField === 'targetRpe'
              ? field.querySelector<HTMLElement>('.rpe-control') ?? field
              : field;
          }
        } else if (target.setIndex != null) {
          const setRowContent = scope.querySelector<HTMLElement>(`[data-import-set-index="${target.setIndex}"]`);
          const setRow = setRowContent ? (setRowContent.closest('.import-set') as HTMLElement ?? setRowContent) : null;
          if (!setRow) {
            if (++attempts < 30) {
              window.setTimeout(tryFocus, 20);
              return;
            }
            destination = exerciseNode ?? dayNode;
            highlight = exerciseNode ?? dayNode;
            control = exerciseNode ?? dayNode;
          } else {
            control = setRow.querySelector<HTMLElement>('input,button,textarea,[tabindex]') ?? setRow;
            destination = setRow;
            highlight = setRow;
          }
        } else {
          destination = exerciseNode ?? dayNode;
          highlight = exerciseNode ?? dayNode;
          control = exerciseNode ?? dayNode;
        }

        if (!scrolled) {
          const scrollTarget = exerciseNode ?? destination;
          revealInScroller(scrollTarget, exerciseNode ? 'start' : 'center', scrollBehavior());
          scrolled = true;
        }
        // On a phone a focused text field raises the keyboard over the issue being shown; the
        // highlight already points at it, and a tap starts the edit.
        const focusable = control && (hasFinePointer() || !control.matches('input, textarea')) ? control : null;
        if (focusable) {
          if (!focusable.hasAttribute('tabindex') && !focusable.matches('input,button,textarea,select,a[href]')) {
            focusable.setAttribute('tabindex', '-1');
          }
          focusable.focus({ preventScroll: true });
        }
        if (!highlight.classList.contains('issue-focus')) {
          highlight.classList.add('issue-focus');
          window.setTimeout(() => highlight.classList.remove('issue-focus'), 1800);
        }
        if (focusable && attempts < 15) {
          attempts++;
          window.setTimeout(tryFocus, 25);
        }
      };
      window.setTimeout(tryFocus, 25);
    };
    reveal();
  }, [draft.workouts, setExpandedDay, setSelectedWeek, weeks]);

  useImperativeHandle(ref, () => ({ focusIssue }), [focusIssue]);

  // A saved exercise edit rewrites the whole draft, so the other occurrences it reaches change in
  // the same revision-checked write as the exercise itself.
  const frozenDayIds = locks?.lockedDayIds;
  const editing = useMemo<Omit<ExerciseEditing, 'unsaved'>>(() => ({
    saveAll: edits => (onExerciseChange ?? onDraftChange)(applyExerciseEdits(normalizedDraft, edits, exercises, frozenDayIds)),
    reach: (base, edited) => previewReach(normalizedDraft, base, edited, frozenDayIds, exercises),
    keepWrittenName: editorMode === 'import'
  }), [editorMode, exercises, frozenDayIds, normalizedDraft, onDraftChange, onExerciseChange]);

  if (!week) return null;

  // The library shows a saved program inside its own card, so the view-only timeline carries no
  // heading, actions, or editing dialogs of its own.
  if (readOnly) {
    return <section className="import-program-card readonly-program-timeline" data-editor-mode="readonly">
      <ProgramStructureBar structure={structure} readOnly />
      <ProgramDayList structure={structure} exercises={exercises} openDay={expandedDay} setOpenDay={setExpandedDay}
        onDayChange={onDayChange} editing={editing} readOnly />
    </section>;
  }

  return <>
    <section className="panel import-program-card ptl-timeline-card" data-editor-mode={editorMode}>
      <div className="section-heading import-program-heading ptl-header">
        <div className="import-program-title ptl-title-block">
          <div className="ptl-title-content">
            <span className="ptl-kicker">{weeks.length} {weeks.length === 1 ? 'week' : 'weeks'}</span>
            {editableProgramName
              ? <Field
                  label="Program name"
                  name="program-name"
                  placeholder="e.g. Upper / Lower 4-day"
                  value={draft.programName}
                  onChange={event => onProgramNameChange?.(event.currentTarget.value)}
                  className="ptl-program-name-field"
                />
              : <h2 className="ptl-title-text">{draft.programName}</h2>}
          </div>
        </div>
        {(onAcceptProgram || onRestoreDraft || onDiscardDraft) && <div className="import-program-actions ptl-actions-group">
          <div className="ptl-actions-row">
            {onAcceptProgram && !acceptable && blockedAction && (
              <Button variant="secondary" onClick={blockedAction.onClick} className="ptl-primary-btn">
                {blockedAction.label}
              </Button>
            )}
            {onAcceptProgram && !(blockedAction && !acceptable) && (
              <Button
                variant="primary"
                disabled={busy || !acceptable}
                title={!acceptable ? actionHint ?? 'Resolve review items before creating the program' : undefined}
                onClick={onAcceptProgram}
                className="ptl-primary-btn"
              >
                {actionLabel}
              </Button>
            )}
            {(onRestoreDraft || onDiscardDraft) && (
              <div className="ptl-menu-wrap">
                <MenuButton label="Draft actions" offset={12} triggerClassName="program-actions-trigger ptl-actions-trigger">
                  {canRestoreDraft && onRestoreDraft && (
                    <MenuItem disabled={busy && !canRestoreDraft} onClick={onRestoreDraft}>
                      <RotateCcw size={14} />Restore default draft
                    </MenuItem>
                  )}
                  {onDiscardDraft && (
                    <MenuItem destructive disabled={busy} onClick={onDiscardDraft}>
                      <Trash2 size={14} />Discard draft
                    </MenuItem>
                  )}
                </MenuButton>
              </div>
            )}
          </div>
          {onAcceptProgram && !acceptable && !blockedAction && (
            <p className="ptl-action-hint" role="status">
              {actionHint ?? 'Resolve review items before creating the program'}
            </p>
          )}
        </div>}
      </div>

      <ProgramStructureBar structure={structure} />
      <ProgramDayList
        structure={structure}
        exercises={exercises}
        openDay={expandedDay}
        setOpenDay={setExpandedDay}
        onDayChange={onDayChange}
        editing={editing}
        onCustomExerciseCreated={onCustomExerciseCreated}
        restorableExerciseLineIds={restorableExerciseLineIds}
        onRestoreExercise={onRestoreExercise}
        saveProblem={saveProblem}
        fullDayMenu={editorMode === 'import'}
      />
    </section>
    <ProgramStructureModals structure={structure} />
  </>;
});
