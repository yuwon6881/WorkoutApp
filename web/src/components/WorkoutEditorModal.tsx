import { useMemo, useRef, useState } from 'react';
import { Dumbbell, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { DraftExercise, Exercise } from '../types';
import { ApiError, api } from '../lib/api';
import { getPlannedMuscleCredits } from '../lib/programMuscles';
import { MAX_EXERCISES_PER_WORKOUT } from '../lib/programLimits';
import { validateName, validateTemplateDraft } from '../lib/validation';
import { moveLine, pairLines, removeLine, unlinkLine } from '../lib/supersets';
import { editWorkoutDraft, libraryExercise, withRestoredExercise, workoutDraftSnapshot, type WorkoutDraft } from '../lib/workoutEditorDraft';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { InlineError } from './ui/InlineError';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { Modal } from './ui/Modal';
import { DayExercises } from './DayExercises';
import { ExerciseGroupList } from './ExerciseGroupList';
import { ExerciseLibrary } from './Exercises';
import { ExercisePrescriptionCard } from './ExercisePrescriptionCard';
import { ProgramMusclePreview } from './ProgramMusclePreview';
import { useOpenExercise } from './useOpenExercise';
import { useRepRangeMemory } from './useRepRangeMemory';
import './ProgramDaySurface.css';

const messageOf = (failure: unknown, fallback: string) => failure instanceof ApiError ? failure.message : fallback;

/// A saved workout's editor. It is the program day editor's twin: the same exercise cards in the same
/// dialog, but everything is held here and written by the one Save.
export function WorkoutEditorModal({ initialDraft, exercises, busy, onSave, onDelete, onClose, onCustomExerciseCreated }: {
  initialDraft: WorkoutDraft;
  exercises: Exercise[];
  busy: boolean;
  onSave: (draft: WorkoutDraft) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
  onCustomExerciseCreated?: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<WorkoutDraft>(initialDraft);
  // What the server holds, which moves on when a default is restored: that is already saved.
  const [saved, setSaved] = useState(() => workoutDraftSnapshot(initialDraft));
  const { openId, open: openExercise, toggle } = useOpenExercise(initialDraft.exercises.map(exercise => exercise.lineId));
  const getRepRangeMemory = useRepRangeMemory();
  const [pickerOpen, setPickerOpen] = useState(false);
  // The picker stays open so several movements can be added in one visit: what the workout held
  // when it opened is left out, and each one added since stays in place marked Added.
  const [pickerExclude, setPickerExclude] = useState<string[]>([]);
  const [pickerAdded, setPickerAdded] = useState<string[]>([]);
  const [asking, setAsking] = useState<'delete' | 'discard' | null>(null);
  const [error, setError] = useState('');
  const [nameError, setNameError] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const changed = workoutDraftSnapshot(draft) !== saved;

  const muscleSummary = useMemo(
    () => getPlannedMuscleCredits(draft.exercises, exercises),
    [draft.exercises, exercises]
  );

  const setExercises = (change: (current: DraftExercise[]) => DraftExercise[]) =>
    setDraft(current => ({ ...current, exercises: change(current.exercises) }));

  function openPicker() {
    setPickerExclude(draft.exercises.map(e => e.exerciseId).filter((id): id is string => id !== null));
    setPickerAdded([]);
    setPickerOpen(true);
  }

  function addExercise(id: string) {
    const chosen = exercises.find(e => e.id === id);
    if (!chosen || pickerAdded.includes(id)) return;
    const added = libraryExercise(chosen);
    setExercises(current => [...current, added]);
    // One movement added opens to be set up; several stay a list to go through.
    openExercise(pickerAdded.length === 0 ? added.lineId : null);
    setPickerAdded(current => [...current, id]);
    if (draft.exercises.length + 1 >= MAX_EXERCISES_PER_WORKOUT) setPickerOpen(false);
  }

  async function restoreWorkout() {
    if (!draft.id) return;
    setError('');
    try {
      const restored = editWorkoutDraft(await api.restoreTemplate(draft.id, draft.revision ?? undefined));
      setDraft(restored);
      setSaved(workoutDraftSnapshot(restored));
    } catch (failure) {
      setError(messageOf(failure, 'Could not restore default workout.'));
    }
  }

  async function restoreExercise(templateId: string, exerciseId: string) {
    await api.restoreTemplateSubstitution(templateId, {
      templateExerciseId: exerciseId,
      scope: 'slot',
      revision: draft.revision ?? undefined,
      idempotencyId: crypto.randomUUID()
    });
    const updated = await api.getTemplate(templateId);
    setDraft(current => withRestoredExercise(current, updated, exerciseId));
    setSaved(workoutDraftSnapshot(editWorkoutDraft(updated)));
  }

  async function save() {
    const nameProblem = validateName(draft.name, 'Workout name');
    if (nameProblem) {
      setNameError(nameProblem);
      setError('');
      nameInput.current?.focus();
      return;
    }
    const problem = validateTemplateDraft(draft.name, draft.exercises, exercises);
    setError(problem ?? '');
    if (problem) return;
    try {
      await onSave(draft);
    } catch (failure) {
      setError(messageOf(failure, 'Could not save the workout. Try again.'));
    }
  }

  async function remove(id: string) {
    try {
      await onDelete(id);
    } catch (failure) {
      setAsking(null);
      setError(messageOf(failure, 'Could not delete the workout. Try again.'));
    }
  }

  const templateId = draft.id;
  const close = () => changed ? setAsking('discard') : onClose();

  return <>
    <Modal title={templateId ? 'Edit workout' : 'Build a workout'} wide onClose={close} className="day-detail-modal import-day-modal"
      headerActions={templateId ? <MenuButton label={`Actions for ${draft.name || 'this workout'}`}>
        {draft.canRestore && <MenuItem disabled={busy} onClick={() => void restoreWorkout()}><RotateCcw size={14} />Restore default</MenuItem>}
        <MenuItem destructive disabled={busy} onClick={() => setAsking('delete')}><Trash2 size={14} />Delete workout</MenuItem>
      </MenuButton> : undefined}>
      <div className="modal-body day-detail-modal-body">
        <div className="ids-day-editor day-editor">
          <div className="ids-day-fields day-editor-fields">
            <Field
              ref={nameInput}
              className="ids-day-name-field day-name-field"
              label="Workout name"
              value={draft.name}
              placeholder="e.g. Full Body Power or Push A"
              error={nameError || undefined}
              onChange={e => {
                setDraft({ ...draft, name: e.target.value });
                if (nameError) setNameError('');
              }}
            />
          </div>
          {draft.canRestore && draft.isLegacyBaseline && <p className="muted small-copy">
            Restore default goes back to the oldest version kept.
          </p>}
          {draft.exercises.length > 0 && <div className="draft-day-muscles"><ProgramMusclePreview summary={muscleSummary} /></div>}
          {draft.exercises.length === 0 && <div className="empty-message">
            <Dumbbell size={28} aria-hidden="true" />
            <h4>No exercises added yet</h4>
            <p>Add exercises from the library, then set their reps, effort and rest.</p>
          </div>}
          {draft.exercises.length > 0 && <DayExercises exercises={draft.exercises}><ExerciseGroupList exercises={draft.exercises}>{exercise => {
            const line = exercise.lineId;
            return <ExercisePrescriptionCard
              key={line}
              exercise={exercise}
              onChange={next => setExercises(current => current.map(item => item.lineId === line ? next : item))}
              open={openId === line}
              onToggle={heading => toggle(line, heading)}
              exercises={exercises}
              allExercises={draft.exercises}
              rememberedRepWidths={getRepRangeMemory(line)}
              onRemove={() => setExercises(current => removeLine(current, line))}
              onMove={by => setExercises(current => moveLine(current, line, by))}
              onPairExercises={target => setExercises(current => pairLines(current, line, target))}
              onUnlinkExercise={() => setExercises(current => unlinkLine(current, line))}
              onCustomExerciseCreated={onCustomExerciseCreated}
              onRestore={templateId && draft.restorable.includes(line) ? () => restoreExercise(templateId, line) : undefined}
            />;
          }}</ExerciseGroupList></DayExercises>}
          <div className="ids-add-exercise-row">
            <Button variant="secondary" className="ids-add-exercise-button" onClick={openPicker}
              disabled={draft.exercises.length >= MAX_EXERCISES_PER_WORKOUT}
              title={draft.exercises.length >= MAX_EXERCISES_PER_WORKOUT ? `A workout holds up to ${MAX_EXERCISES_PER_WORKOUT} exercises` : undefined}>
              <Plus size={16} aria-hidden="true" /><span>Add exercise</span>
            </Button>
          </div>
        </div>
      </div>
      <div className="modal-actions">
        {error && <InlineError className="modal-actions-error" live="off">{error}</InlineError>}
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save workout'}</Button>
      </div>
    </Modal>

    {pickerOpen && <Modal title="Add exercise to workout" wide onClose={() => setPickerOpen(false)}>
      <div className="modal-body">
        <ExerciseLibrary exercises={exercises} exclude={pickerExclude} added={pickerAdded} onSelect={addExercise} />
      </div>
      <div className="modal-actions picker-done-actions">
        {pickerAdded.length > 0 && <span className="picker-added-count" role="status">
          {pickerAdded.length} {pickerAdded.length === 1 ? 'exercise' : 'exercises'} added
        </span>}
        <Button variant="primary" onClick={() => setPickerOpen(false)}>Done</Button>
      </div>
    </Modal>}

    {asking === 'discard' && <Modal title="Discard unsaved changes?" onClose={() => setAsking(null)}>
      <div className="modal-body"><p>{templateId ? 'This workout goes back to how it was last saved.' : 'This workout has not been saved yet.'}</p></div>
      <div className="modal-actions">
        <Button variant="destructive" onClick={onClose}>Discard changes</Button>
        <Button variant="primary" onClick={() => setAsking(null)}>Keep editing</Button>
      </div>
    </Modal>}

    {asking === 'delete' && templateId && <Modal title="Delete this workout?" onClose={() => setAsking(null)}>
      <div className="modal-body"><p>Your completed sessions stay in your history.</p></div>
      <div className="modal-actions">
        <Button onClick={() => setAsking(null)}>Keep workout</Button>
        <Button variant="destructive" disabled={busy} onClick={() => void remove(templateId)}>Delete workout</Button>
      </div>
    </Modal>}
  </>;
}
