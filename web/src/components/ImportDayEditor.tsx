import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Moon, Plus } from 'lucide-react';
import type { DraftWorkout, Exercise } from '../types';
import { exerciseCredits } from '../lib/programMuscles';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { blankExercise } from '../lib/importDraftWeeks';
import { moveLine, pairLines, removeLine, unlinkLine } from '../lib/supersets';
import { ExerciseEditor } from './ImportExerciseEditor';
import { ExerciseGroupList } from './ExerciseGroupList';
import { useOpenExercise } from './useOpenExercise';
import type { ExerciseEditing } from '../lib/exerciseEditScope';
import './ImportDaySheet.css';
import {InlineError} from './ui/InlineError';

export function DayEditor({
  day,
  exercises,
  onChange,
  editing,
  onCustomExerciseCreated,
  restorableExerciseLineIds,
  onRestoreExercise,
  getRepRangeMemory,
  selectedMuscle
}: {
  day: DraftWorkout;
  exercises: Exercise[];
  onChange: (day: DraftWorkout) => Promise<void>;
  editing: ExerciseEditing;
  onCustomExerciseCreated?: () => Promise<void>;
  restorableExerciseLineIds?: string[];
  onRestoreExercise?: (exerciseLineId: string) => Promise<void>;
  getRepRangeMemory: (exerciseLineId: string) => Map<number, number>;
  selectedMuscle?: string | null;
}) {
  const [draft, setDraft] = useState(day);
  const [saveError, setSaveError] = useState('');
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
    if (draft.exercises.length <= 1) return;
    editing.unsaved.delete(lineId);
    save({ ...draft, exercises: removeLine(draft.exercises, lineId) });
  };

  const handleAddExercise = () => {
    const added = blankExercise();
    save({ ...draft, exercises: [...draft.exercises, added] });
    open(added.lineId);
  };

  // When a muscle tile is selected, compute which exercises contribute to it so non-contributing
  // exercises are visually dimmed.
  const catalogById = useMemo(() => new Map(exercises.map(e => [e.id, e])), [exercises]);
  const dimSet = useMemo(() => {
    if (!selectedMuscle) return null;
    const dimmed = new Set<string>();
    for (const ex of draft.exercises) {
      const catalogExercise = ex.exerciseId ? catalogById.get(ex.exerciseId) : undefined;
      const credits = exerciseCredits(ex.sourceName, catalogExercise);
      if (!credits.has(selectedMuscle)) dimmed.add(ex.lineId);
    }
    return dimmed;
  }, [selectedMuscle, draft.exercises, catalogById]);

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
      {draft.isRestDay ? (
        <div className="ids-rest-callout rest-callout" role="status">
          <span className="ids-rest-icon" aria-hidden="true">
            <Moon size={20} />
          </span>
          <div className="ids-rest-content">
            <strong className="ids-rest-title">Rest day</strong>
            <p className="ids-rest-message">No exercises are scheduled for this slot.</p>
          </div>
        </div>
      ) : (
        <ExerciseGroupList exercises={draft.exercises}>{exercise => (
          <div
            key={exercise.lineId}
            data-exercise-line={exercise.lineId}
            className={dimSet?.has(exercise.lineId) ? 'import-exercise-dim-wrap exercise-dimmed' : 'import-exercise-dim-wrap'}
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
              canRestore={restorableExerciseLineIds?.includes(exercise.lineId)}
              onRestore={onRestoreExercise ? () => onRestoreExercise(exercise.lineId) : undefined}
            />
          </div>
        )}</ExerciseGroupList>
      )}
      {!draft.isRestDay && (
        <div className="ids-add-exercise-row">
          <Button
            variant="secondary"
            className="ids-add-exercise-button day-add-exercise-button"
            onClick={handleAddExercise}
          >
            <Plus size={16} aria-hidden="true" />
            <span>Add exercise</span>
          </Button>
        </div>
      )}
      {!draft.isRestDay && <details className="ids-repeats" data-import-field="repeats">
        <summary>Future repeats <span>{draft.repeatGroup || 'Unlinked'}<ChevronDown size={18} aria-hidden="true" /></span></summary>
        <p>Use the same group on matching days, even in alternating weeks. Give the same exercise the same link on those days, never two exercises one link on a day. Leave a link blank when unsure: that exercise then changes only on workouts you pick.</p>
        <Field name="repeatGroup" label="Day group" value={draft.repeatGroup ?? ''} onChange={e => setDraft({ ...draft, repeatGroup: e.target.value })} onBlur={saveTyped} />
        {draft.exercises.map((row, i) => <Field key={row.lineId} name={'role-' + row.lineId} label={i + 1 + '. ' + row.sourceName + ' link'} value={row.repeatRole ?? ''}
          onChange={e => setDraft({ ...draft, exercises: draft.exercises.map(item => item === row ? { ...item, repeatRole: e.target.value } : item) })} onBlur={saveTyped} />)}
      </details>}
    </div>
  );
}
