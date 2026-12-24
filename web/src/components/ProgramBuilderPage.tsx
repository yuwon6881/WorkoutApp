import { useCallback, useEffect, useRef, useState } from 'react';
import type { DraftWorkout, Exercise, ProgramDraft, ProgramEditorDocument } from '../types';
import { validateProgramEditorDocument } from '../lib/validation';
import { recurrenceIssues } from '../lib/recurrenceIssues';
import { ApiError, api } from '../lib/api';
import { newProgramSave } from '../lib/newProgramSave';
import { ProgramOutline, type ProgramOutlineHandle } from './ProgramOutline';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { BackButton } from './ui/BackButton';
import { Modal } from './ui/Modal';
import './ProgramTimeline.css';
import './ProgramStructureBar.css';

/// The whole program is built in the browser and reaches the server once, when the lifter asks for
/// the program. Nothing half-built is stored, so leaving is a confirmed decision.
export function ProgramBuilderPage({ initialDraft, exercises, onBack, onCreated, onCustomExerciseCreated }: {
  initialDraft: ProgramDraft;
  exercises: Exercise[];
  onBack: () => void;
  onCreated: () => Promise<void> | void;
  onCustomExerciseCreated?: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<ProgramEditorDocument>(initialDraft);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [validationError, setValidationError] = useState('');
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const outlineRef = useRef<ProgramOutlineHandle>(null);
  const [save] = useState(() => newProgramSave({ create: api.createProgramFromEditor, edit: api.updateProgramPlan }));
  // The same questions the server asks of a new program, so it is never refused only once it is sent.
  const issue = validateProgramEditorDocument(draft, true, true, exercises, () => true) ?? recurrenceIssues(draft)[0];

  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, []);

  const update = useCallback((next: ProgramEditorDocument) => {
    setDraft(next);
    setValidationError('');
  }, []);

  const changeDay = useCallback(async (day: DraftWorkout) => {
    update({ ...draft, workouts: draft.workouts.map(item => item.lineId === day.lineId ? day : item) });
  }, [draft, update]);

  const create = useCallback(async () => {
    if (issue) {
      setValidationError(issue);
      const unmappedDay = draft.workouts.find(day => !day.isRestDay && day.exercises.some(exercise => !exercise.exerciseId));
      const unmappedExercise = unmappedDay?.exercises.find(exercise => !exercise.exerciseId);
      if (unmappedDay && unmappedExercise) {
        setExpandedDay(unmappedDay.lineId);
        outlineRef.current?.focusField({ workoutLineId: unmappedDay.lineId, exerciseLineId: unmappedExercise.lineId, field: 'library' });
      } else if (!draft.programName.trim()) {
        document.querySelector<HTMLInputElement>('[name="program-name"]')?.focus();
      } else {
        const first = draft.workouts.find(day => !day.isRestDay) ?? draft.workouts[0];
        if (first) {
          setExpandedDay(first.lineId);
          outlineRef.current?.focusField({ workoutLineId: first.lineId, field: 'name' });
        }
      }
      return;
    }
    setValidationError('');
    setCreating(true);
    try {
      await save(draft);
      void onCreated();
      onBack();
    } catch (failure) {
      setValidationError(failure instanceof ApiError ? failure.message : 'Could not create this program.');
    } finally {
      setCreating(false);
    }
  }, [draft, issue, onBack, onCreated, save]);

  const setProgramName = useCallback((programName: string) => update({ ...draft, programName }), [draft, update]);

  return <div className="program-builder-page ptl-builder-page">
    <div className="page-heading ptl-page-heading">
      <div>
        <BackButton to="workouts" onClick={() => setLeaveConfirmOpen(true)} />
        <h1>Build a program</h1>
      </div>
    </div>

    {validationError && <CardFeedback message={validationError} />}

    <ProgramOutline ref={outlineRef} draft={draft} expandedDay={expandedDay} setExpandedDay={setExpandedDay}
      exercises={exercises} onDayChange={changeDay} onDraftChange={async next => update(next)}
      actionLabel="Create program" editableProgramName onProgramNameChange={setProgramName}
      onCustomExerciseCreated={onCustomExerciseCreated}
      busy={creating}
      onAcceptProgram={() => void create()} />
    {issue && !validationError && (draft.programName.trim() !== '' || issue !== 'Program name is required.') && (
      <p className="program-builder-hint ptl-builder-hint" role="status">{issue}</p>
    )}
    {leaveConfirmOpen && <Modal title="Leave this program?" onClose={() => setLeaveConfirmOpen(false)}>
      <div className="modal-body">
        <p>This program has not been created yet. Leaving discards everything built here.</p>
      </div>
      <div className="modal-actions">
        <Button variant="tertiary" onClick={() => setLeaveConfirmOpen(false)}>Keep editing</Button>
        <Button variant="destructive" onClick={onBack}>Leave and discard</Button>
      </div>
    </Modal>}
  </div>;
}
