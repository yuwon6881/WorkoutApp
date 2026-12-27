import { useMemo, useRef, useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { DraftExercise, Exercise, Template } from '../types';
import { ApiError, api } from '../lib/api';
import { exercisesNotTraining, getPlannedMuscleCredits } from '../lib/programMuscles';
import { MAX_EXERCISES_PER_WORKOUT } from '../lib/programLimits';
import { validateName, validateTemplateDraft } from '../lib/validation';
import { moveLine, pairLines, removeLine, unlinkLine } from '../lib/supersets';
import { editWorkoutDraft, withRestoredExercise, workoutDraftSnapshot, type WorkoutDraft } from '../lib/workoutEditorDraft';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { InlineError } from './ui/InlineError';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { Modal } from './ui/Modal';
import { AddExercisesModal, NoExercisesYet } from './AddExercisesModal';
import { DayExercises } from './DayExercises';
import { ExerciseGroupList } from './ExerciseGroupList';
import { ExercisePrescriptionCard } from './ExercisePrescriptionCard';
import { ProgramMusclePreview } from './ProgramMusclePreview';
import { useOpenExercise } from './useOpenExercise';
import { useRepRangeMemory } from './useRepRangeMemory';
import './ProgramDaySurface.css';

const messageOf = (failure: unknown, fallback: string) => failure instanceof ApiError ? failure.message : fallback;

/// A saved workout's editor. It is the program day editor's twin: the same exercise cards in the same
/// dialog, but everything is held here and written by the one Save.
export function WorkoutEditorModal({ initialDraft, exercises, busy, onSave, onDelete, onClose, onStored, onCustomExerciseCreated }: {
  initialDraft: WorkoutDraft;
  exercises: Exercise[];
  busy: boolean;
  onSave: (draft: WorkoutDraft) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
  /** The workout as the server holds it, when the editor learns of it without a Save: a default brought back, or a newer version loaded. */
  onStored?: (template: Template) => void;
  onCustomExerciseCreated?: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<WorkoutDraft>(initialDraft);
  // What the server holds, which moves on when a default is restored: that is already saved.
  const [saved, setSaved] = useState(() => workoutDraftSnapshot(initialDraft));
  const { openId, open: openExercise, toggle } = useOpenExercise(initialDraft.exercises.map(exercise => exercise.lineId));
  const getRepRangeMemory = useRepRangeMemory();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [asking, setAsking] = useState<'delete' | 'discard' | 'reload' | null>(null);
  const [error, setError] = useState('');
  // Another device saved this workout first; its version can be loaded in place of this one.
  const [outdated, setOutdated] = useState(false);
  const [nameError, setNameError] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);
  const changed = workoutDraftSnapshot(draft) !== saved;

  const muscleSummary = useMemo(
    () => getPlannedMuscleCredits(draft.exercises, exercises),
    [draft.exercises, exercises]
  );
  const [selectedMuscle, setSelectedMuscle] = useState<string | null>(null);
  const dimmed = useMemo(() => exercisesNotTraining(draft.exercises, selectedMuscle, exercises), [draft.exercises, selectedMuscle, exercises]);

  const setExercises = (change: (current: DraftExercise[]) => DraftExercise[]) =>
    setDraft(current => ({ ...current, exercises: change(current.exercises) }));

  /// Takes on the workout as the server holds it, here and in the library behind this editor.
  function takeStored(template: Template) {
    const stored = editWorkoutDraft(template);
    setDraft(stored);
    setSaved(workoutDraftSnapshot(stored));
    setError('');
    setOutdated(false);
    onStored?.(template);
  }

  async function loadNewer(id: string) {
    setAsking(null);
    try {
      takeStored(await api.getTemplate(id));
    } catch (failure) {
      setError(messageOf(failure, 'Could not load the newer version. Try again.'));
    }
  }

  async function restoreWorkout() {
    if (!draft.id) return;
    setError('');
    try {
      takeStored(await api.restoreTemplate(draft.id, draft.revision ?? undefined));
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
    onStored?.(updated);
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
    setOutdated(false);
    if (problem) return;
    try {
      await onSave(draft);
    } catch (failure) {
      setError(messageOf(failure, 'Could not save the workout. Try again.'));
      setOutdated(Boolean(draft.id) && failure instanceof ApiError && failure.conflict);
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
          {draft.exercises.length > 0 && <div className="draft-day-muscles">
            <ProgramMusclePreview summary={muscleSummary} selectedMuscle={selectedMuscle} onMuscleSelect={setSelectedMuscle} />
          </div>}
          {draft.exercises.length === 0 && <NoExercisesYet />}
          {draft.exercises.length > 0 && <DayExercises exercises={draft.exercises} selectedMuscle={selectedMuscle} dimmed={dimmed}><ExerciseGroupList exercises={draft.exercises}>{exercise => {
            const line = exercise.lineId;
            return <ExercisePrescriptionCard
              key={line}
              exercise={exercise}
              onChange={next => setExercises(current => current.map(item => item.lineId === line ? next : item))}
              dimmed={dimmed?.has(line)}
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
            <Button variant="secondary" className="ids-add-exercise-button" onClick={() => setPickerOpen(true)}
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
        {/* Saving over a newer version is always refused, so loading it takes Save's place. */}
        {outdated && templateId
          ? <Button variant="primary" onClick={() => changed ? setAsking('reload') : void loadNewer(templateId)}>Load the newer version</Button>
          : <Button variant="primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save workout'}</Button>}
      </div>
    </Modal>

    {pickerOpen && <AddExercisesModal title="Add exercise to workout" planned={draft.exercises} exercises={exercises} onClose={() => setPickerOpen(false)}
      onCustomExerciseCreated={onCustomExerciseCreated}
      onAdd={(added, alone) => {
        setExercises(current => [...current, added]);
        openExercise(alone ? added.lineId : null);
      }} />}

    {asking === 'discard' && <Modal title="Discard unsaved changes?" onClose={() => setAsking(null)}>
      <div className="modal-body"><p>{templateId ? 'This workout goes back to how it was last saved.' : 'This workout has not been saved yet.'}</p></div>
      <div className="modal-actions">
        <Button variant="destructive" onClick={onClose}>Discard changes</Button>
        <Button variant="primary" onClick={() => setAsking(null)}>Keep editing</Button>
      </div>
    </Modal>}

    {asking === 'reload' && templateId && <Modal title="Load the newer version?" onClose={() => setAsking(null)}>
      <div className="modal-body"><p>It was saved on another device. Loading it discards the changes you made here.</p></div>
      <div className="modal-actions">
        <Button variant="destructive" onClick={() => void loadNewer(templateId)}>Discard and load</Button>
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
