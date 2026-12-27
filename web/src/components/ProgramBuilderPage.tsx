import { useCallback, useRef, useState } from 'react';
import type { DraftWorkout, Exercise, ProgramDraft, ProgramEditorDocument } from '../types';
import { validateProgramEditorDocument } from '../lib/validation';
import { recurrenceIssues } from '../lib/recurrenceIssues';
import { ApiError, api } from '../lib/api';
import { newProgramSave } from '../lib/newProgramSave';
import { isDayEmpty } from '../lib/programDraftWeeks';
import { firstProgramProblem } from '../lib/programProblem';
import { ProgramOutline, type ProgramOutlineHandle } from './ProgramOutline';
import { CardFeedback } from './ui/CardFeedback';
import { BackButton } from './ui/BackButton';
import { useLeaveGuard } from './useLeaveGuard';
import './ProgramTimeline.css';
import './ProgramStructureBar.css';

/// The whole program is built in the browser and reaches the server once, when the lifter asks for
/// the program. Nothing half-built is stored, so leaving one that has something in it is confirmed.
export function ProgramBuilderPage({ initialDraft, exercises, onBack, onCreated, onCustomExerciseCreated }: {
  initialDraft: ProgramDraft;
  exercises: Exercise[];
  onBack: () => void;
  onCreated: (name: string) => Promise<void> | void;
  onCustomExerciseCreated?: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<ProgramEditorDocument>(initialDraft);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [validationError, setValidationError] = useState('');
  const [creating, setCreating] = useState(false);
  const outlineRef = useRef<ProgramOutlineHandle>(null);
  const [save] = useState(() => newProgramSave({ create: api.createProgramFromEditor, edit: api.updateProgramPlan }));
  // The same questions the server asks of a new program, so it is never refused only once it is sent.
  const issue = validateProgramEditorDocument(draft, true, true, exercises, () => true) ?? recurrenceIssues(draft)[0];

  const started = draft.programName.trim() !== '' || draft.workouts.length > 1 || !draft.workouts.every(isDayEmpty);
  const { leave, question } = useLeaveGuard({ unsaved: started, onBack, title: 'Leave this program?',
    body: 'This program has not been created yet. Leaving discards everything built here.' });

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
      const problem = firstProgramProblem(draft, exercises);
      if (problem?.field === 'program-name') document.querySelector<HTMLInputElement>('[name="program-name"]')?.focus();
      else if (problem) {
        setExpandedDay(problem.workoutLineId);
        outlineRef.current?.focusField(problem);
      }
      return;
    }
    setValidationError('');
    setCreating(true);
    try {
      await save(draft);
      void onCreated(draft.programName.trim());
      onBack();
    } catch (failure) {
      setValidationError(failure instanceof ApiError ? failure.message : 'Could not create this program.');
    } finally {
      setCreating(false);
    }
  }, [draft, exercises, issue, onBack, onCreated, save]);

  const setProgramName = useCallback((programName: string) => update({ ...draft, programName }), [draft, update]);

  return <div className="program-builder-page ptl-builder-page">
    <div className="page-heading ptl-page-heading">
      <div>
        <BackButton to="workouts" onClick={leave} />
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
    {question}
  </div>;
}
