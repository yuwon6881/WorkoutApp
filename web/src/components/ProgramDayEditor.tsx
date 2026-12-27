import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import type { DraftExercise, DraftWorkout, Exercise } from '../types';
import { exercisesNotTraining } from '../lib/programMuscles';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { MAX_EXERCISES_PER_WORKOUT } from '../lib/programLimits';
import { moveLine, pairLines, removeLine, unlinkLine } from '../lib/supersets';
import { AddExercisesModal, NoExercisesYet } from './AddExercisesModal';
import { DayExercises } from './DayExercises';
import { ExerciseEditor } from './ProgramExerciseEditor';
import { ExerciseGroupList } from './ExerciseGroupList';
import { useOpenExercise } from './useOpenExercise';
import type { ExerciseEditing } from '../lib/exerciseEditScope';
import './ProgramDaySheet.css';
import {InlineError} from './ui/InlineError';

/// The exercises of one workout day. A rest day has none, so it has no editor to open.
export function DayEditor({
  day,
  exercises,
  onChange,
  editing,
  onCustomExerciseCreated,
  getRepRangeMemory,
  selectedMuscle,
  children
}: {
  day: DraftWorkout;
  exercises: Exercise[];
  onChange: (day: DraftWorkout) => Promise<void>;
  editing: ExerciseEditing;
  onCustomExerciseCreated?: () => Promise<void>;
  getRepRangeMemory: (exerciseLineId: string) => Map<number, number>;
  selectedMuscle?: string | null;
  /** What the day trains, between its name and its exercises. */
  children?: ReactNode;
}) {
  const [draft, setDraft] = useState(day);
  const [saveError, setSaveError] = useState('');
  const [adding, setAdding] = useState(false);
  useEffect(() => setDraft(day), [day]);
  const { openId, open, toggle } = useOpenExercise(day.exercises.map(exercise => exercise.lineId));

  const save = (next: DraftWorkout) => {
    setDraft(next);
    setSaveError('');
    void onChange(next).catch(failure =>
      setSaveError(failure instanceof Error ? failure.message : 'Could not save this day. Your edits are kept.')
    );
  };

  /// Names and links are saved when their field is left, and only when something was typed.
  const saveTyped = () => { if (draft !== day) save(draft); };

  const handleRemoveExercise = (lineId: string) => {
    editing.unsaved.delete(lineId);
    save({ ...draft, exercises: removeLine(draft.exercises, lineId) });
  };

  const handleAddExercise = (added: DraftExercise, alone: boolean) => {
    save({ ...draft, exercises: [...draft.exercises, added] });
    open(alone ? added.lineId : null);
  };

  const dimmed = useMemo(() => exercisesNotTraining(draft.exercises, selectedMuscle, exercises), [selectedMuscle, draft.exercises, exercises]);

  return (
    <div className="ids-day-editor day-editor">
      {saveError && <InlineError>{saveError}</InlineError>}
      <div className="ids-day-fields day-editor-fields">
        <Field
          name={`day-name-${draft.lineId}`}
          className="ids-day-name-field day-name-field"
          label="Day name"
          value={draft.name}
          data-import-field="name"
          onChange={event => setDraft({ ...draft, name: event.target.value })}
          onBlur={saveTyped}
        />
      </div>
      {children}
      {draft.exercises.length === 0 ? <NoExercisesYet /> : <DayExercises exercises={draft.exercises} selectedMuscle={selectedMuscle} dimmed={dimmed}>
        <ExerciseGroupList exercises={draft.exercises}>{exercise => (
          <div
            key={exercise.lineId}
            data-exercise-line={exercise.lineId}
            className={dimmed?.has(exercise.lineId) ? 'import-exercise-dim-wrap exercise-dimmed' : 'import-exercise-dim-wrap'}
          >
            <ExerciseEditor
              exercise={exercise}
              open={openId === exercise.lineId}
              onToggle={heading => toggle(exercise.lineId, heading)}
              exercises={exercises}
              allDayExercises={draft.exercises}
              rememberedRepWidths={getRepRangeMemory(exercise.lineId)}
              editing={editing}
              onRemove={() => handleRemoveExercise(exercise.lineId)}
              onMove={by => save({ ...draft, exercises: moveLine(draft.exercises, exercise.lineId, by) })}
              onPairExercises={targetLineId => save({ ...draft, exercises: pairLines(draft.exercises, exercise.lineId, targetLineId) })}
              onUnlinkExercise={() => save({ ...draft, exercises: unlinkLine(draft.exercises, exercise.lineId) })}
              onCustomExerciseCreated={onCustomExerciseCreated}
            />
          </div>
        )}</ExerciseGroupList>
      </DayExercises>}
      <div className="ids-add-exercise-row">
        <Button
          variant="secondary"
          className="ids-add-exercise-button day-add-exercise-button"
          disabled={draft.exercises.length >= MAX_EXERCISES_PER_WORKOUT}
          title={draft.exercises.length >= MAX_EXERCISES_PER_WORKOUT ? `A workout holds up to ${MAX_EXERCISES_PER_WORKOUT} exercises` : undefined}
          data-import-field="add"
          onClick={() => setAdding(true)}
        >
          <Plus size={16} aria-hidden="true" />
          <span>Add exercise</span>
        </Button>
      </div>
      <details className="ids-repeats" data-import-field="repeats">
        <summary>Future repeats <span>{draft.repeatGroup || 'Unlinked'}<ChevronDown size={18} aria-hidden="true" /></span></summary>
        <p>Days in the same group repeat each other. Give an exercise the same link on each of them, and never two exercises one link on a day. Unsure? Leave it blank.</p>
        <Field name="repeatGroup" label="Day group" value={draft.repeatGroup ?? ''} onChange={e => setDraft({ ...draft, repeatGroup: e.target.value })} onBlur={saveTyped} />
        {draft.exercises.map((row, i) => <Field key={row.lineId} name={'role-' + row.lineId} label={i + 1 + '. ' + row.sourceName + ' link'} value={row.repeatRole ?? ''}
          onChange={e => setDraft({ ...draft, exercises: draft.exercises.map(item => item === row ? { ...item, repeatRole: e.target.value } : item) })} onBlur={saveTyped} />)}
      </details>
      {adding && <AddExercisesModal title={`Add exercises to ${draft.name.trim() || 'this day'}`} planned={draft.exercises} exercises={exercises}
        onAdd={handleAddExercise} onClose={() => setAdding(false)} onCustomExerciseCreated={onCustomExerciseCreated} />}
    </div>
  );
}
