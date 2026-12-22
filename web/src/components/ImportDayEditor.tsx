import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Moon, Plus } from 'lucide-react';
import type { DraftExercise, DraftWorkout, Exercise } from '../types';
import { exerciseCredits } from '../lib/programMuscles';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { pairExercises, unlinkExercise } from '../lib/supersets';
import { ExerciseEditor, blankExercise } from './ImportExerciseEditor';
import { useOpenExercise } from './useOpenExercise';
import { SupersetGroupHeader } from './SupersetTag';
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

  const groups: DraftExercise[][] = [];
  for (const exercise of draft.exercises) {
    const prefix = exercise.sequenceGroup.trim().match(/^[A-Za-z]+/)?.[0] ?? '';
    const previous = groups.at(-1)?.[0]?.sequenceGroup.match(/^[A-Za-z]+/)?.[0] ?? '';
    if (prefix && prefix === previous) groups.at(-1)!.push(exercise);
    else groups.push([exercise]);
  }

  const handlePairExercises = (idA: string, idB: string) => {
    const updated = pairExercises(
      draft.exercises.map(e => ({ ...e, id: e.lineId })),
      idA,
      idB
    ).map(e => ({ ...e, lineId: e.id }));
    save({ ...draft, exercises: updated });
  };

  const handleUnlinkExercise = (id: string) => {
    const updated = unlinkExercise(
      draft.exercises.map(e => ({ ...e, id: e.lineId })),
      id
    ).map(e => ({ ...e, lineId: e.id }));
    save({ ...draft, exercises: updated });
  };

  const handleRemoveExercise = (lineId: string) => {
    if (draft.exercises.length <= 1) return;
    editing.unsaved.delete(lineId);
    const unlinked = unlinkExercise(
      draft.exercises.map(e => ({ ...e, id: e.lineId })),
      lineId
    ).map(e => ({ ...e, lineId: e.id }));
    const remaining = unlinked.filter(e => e.lineId !== lineId);
    save({ ...draft, exercises: remaining });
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
          onBlur={() => save(draft)}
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
        <div className="ids-exercise-groups">
          {groups.map((group, groupIndex) => (
            <div className={group.length > 1 ? 'ids-superset-block superset-block' : 'ids-single-block'} key={groupIndex}>
              {group.length > 1 && <SupersetGroupHeader sequenceGroup={group[0].sequenceGroup} count={group.length} />}
              <div className="ids-group-exercises">
                {group.map(exercise => (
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
                      onPairExercises={targetLineId => handlePairExercises(exercise.lineId, targetLineId)}
                      onUnlinkExercise={() => handleUnlinkExercise(exercise.lineId)}
                      onCustomExerciseCreated={onCustomExerciseCreated}
                      canRestore={restorableExerciseLineIds?.includes(exercise.lineId)}
                      onRestore={onRestoreExercise ? () => onRestoreExercise(exercise.lineId) : undefined}
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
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
      {!draft.isRestDay && <details className="ids-repeats">
        <summary>Future repeats <span>{draft.repeatGroup || 'Unlinked'}<ChevronDown size={18} aria-hidden="true" /></span></summary>
        <p>Use the same group on matching days, even in alternating weeks. Give the same exercise the same link on those days, never two exercises one link on a day. Leave a link blank when unsure: that exercise then changes only on workouts you pick.</p>
        <Field name="repeatGroup" label="Day group" value={draft.repeatGroup ?? ''} onChange={e => setDraft({ ...draft, repeatGroup: e.target.value })} onBlur={() => save(draft)} />
        {draft.exercises.map((row, i) => <Field key={row.lineId} name={'role-' + row.lineId} label={i + 1 + '. ' + row.sourceName + ' link'} value={row.repeatRole ?? ''}
          onChange={e => setDraft({ ...draft, exercises: draft.exercises.map(item => item === row ? { ...item, repeatRole: e.target.value } : item) })} onBlur={() => save(draft)} />)}
      </details>}
    </div>
  );
}
