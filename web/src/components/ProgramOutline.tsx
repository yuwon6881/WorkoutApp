import { forwardRef, useImperativeHandle, useMemo } from 'react';
import type { DraftWorkout, Exercise, ProgramDraft } from '../types';
import { previewReach, type ExerciseEditing } from '../lib/exerciseEditScope';
import { applyExerciseEdits } from '../lib/exerciseBatchEdit';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { ProgramStructureBar } from './ProgramStructureBar';
import { ProgramStructureModals } from './ProgramStructureModals';
import { ProgramDayList } from './ProgramDayList';
import { useDraftFieldFocus, type DraftFieldTarget } from './useDraftFieldFocus';
import { useProgramStructureEditor } from './useProgramStructureEditor';
import './ProgramBuilder.css';
import './ProgramTimeline.css';
import './ProgramStructureBar.css';

import type { ProgramEditLocks } from '../lib/programEditLocks';

export type ProgramOutlineHandle = {
  focusField: (target: DraftFieldTarget) => void;
};

export const ProgramOutline = forwardRef<ProgramOutlineHandle, {
  draft: ProgramDraft;
  expandedDay: string | null;
  setExpandedDay: (id: string | null) => void;
  exercises: Exercise[];
  onDayChange: (day: DraftWorkout) => Promise<void>;
  onDraftChange: (draft: ProgramDraft) => Promise<void>;
  onCustomExerciseCreated?: () => Promise<void>;
  actionLabel?: string;
  editableProgramName?: boolean;
  onProgramNameChange?: (name: string) => void;
  busy?: boolean;
  onAcceptProgram?: () => void;
  readOnly?: boolean;
  /// Past weeks and days of an activated program: shown, but never changed.
  locks?: ProgramEditLocks;
}>(function ProgramOutline({
  draft,
  expandedDay,
  setExpandedDay,
  exercises,
  onDayChange,
  onDraftChange,
  onCustomExerciseCreated,
  actionLabel = 'Create program',
  editableProgramName,
  onProgramNameChange,
  busy,
  onAcceptProgram,
  readOnly = false,
  locks
}, ref) {
  const structure = useProgramStructureEditor({ draft, onDraftChange, onDayChange, locks });
  const { normalizedDraft, weeks, week, setSelectedWeek } = structure;

  const focusField = useDraftFieldFocus({ draft, weeks, setSelectedWeek, setExpandedDay });
  useImperativeHandle(ref, () => ({ focusField }), [focusField]);

  // A saved exercise edit rewrites the whole draft, so the other occurrences it reaches change in
  // the same revision-checked write as the exercise itself.
  const frozenDayIds = locks?.lockedDayIds;
  const editing = useMemo<Omit<ExerciseEditing, 'unsaved'>>(() => ({
    saveAll: edits => onDraftChange(applyExerciseEdits(normalizedDraft, edits, exercises, frozenDayIds)),
    reach: (base, edited) => previewReach(normalizedDraft, base, edited, frozenDayIds, exercises)
  }), [exercises, frozenDayIds, normalizedDraft, onDraftChange]);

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
    <section className="panel import-program-card ptl-timeline-card" data-editor-mode="custom">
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
        {onAcceptProgram && <div className="import-program-actions ptl-actions-group">
          <div className="ptl-actions-row">
            <Button variant="primary" disabled={busy} onClick={onAcceptProgram} className="ptl-primary-btn">{actionLabel}</Button>
          </div>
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
      />
    </section>
    <ProgramStructureModals structure={structure} />
  </>;
});
