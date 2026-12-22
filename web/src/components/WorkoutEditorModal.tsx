import { useMemo, useRef, useState } from 'react';
import { Dumbbell, Plus, RotateCcw } from 'lucide-react';
import type { Exercise, SetPrescription, TemplateExercise } from '../types';
import { ApiError, api } from '../lib/api';
import { getPlannedMuscleCredits } from '../lib/programMuscles';
import { withExerciseResistance } from '../lib/draftExerciseSwap';
import { validateName, validateTemplateDraft } from '../lib/validation';
import { pairExercises, unlinkExercise } from '../lib/supersets';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Modal } from './ui/Modal';
import { Select } from './ui/Select';
import { ExerciseLibrary } from './Exercises';
import { ProgramMusclePreview } from './ProgramMusclePreview';
import { useOpenExercise } from './useOpenExercise';
import { WorkoutPrescriptionCard } from './WorkoutPrescriptionCard';
import {InlineError} from './ui/InlineError';

const FOCUS_OPTIONS = [
  'Hypertrophy', 'Strength', 'Powerbuilding', 'Full Body', 'Upper Body', 'Lower Body',
  'Push', 'Pull', 'Legs', 'Arms & Shoulders', 'Core & Conditioning'
] as const;

export type WorkoutDraft = {
  id: string | null;
  name: string;
  focus: string;
  revision: number | null;
  exercises: TemplateExercise[];
  canRestore?: boolean;
  isLegacyBaseline?: boolean;
};

export const blankSetPrescription = (loadModel?: Exercise['loadModel']): SetPrescription => ({
  repMin: 8,
  repMax: 12,
  targetRpe: 8,
  restSeconds: 90,
  tempo: null,
  loadText: null,
  notes: null,
  repsText: null,
  restText: null,
  rir: null,
  warmup: false,
  repsSource: 'userEdited',
  rpeSource: 'userEdited',
  restSource: 'userEdited',
  resistanceMode: loadModel === 'full_bodyweight'
    ? 'bodyweight'
    : loadModel === 'bodyweight_context_only' || loadModel === 'reps_only'
      ? 'reps_only'
      : 'external'
});

export function WorkoutEditorModal({
  initialDraft,
  exercises,
  busy,
  onSave,
  onDelete,
  onClose
}: {
  initialDraft: WorkoutDraft;
  exercises: Exercise[];
  busy: boolean;
  onSave: (draft: WorkoutDraft) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<WorkoutDraft>(initialDraft);
  const { openId, open: openExercise, toggle: toggleExercise } = useOpenExercise(initialDraft.exercises.map(exercise => exercise.id));
  const [pickerOpen, setPickerOpen] = useState(false);
  // The picker stays open so several movements can be added in one visit: what the workout held
  // when it opened is left out, and each one added since stays in place marked Added.
  const [pickerExclude, setPickerExclude] = useState<string[]>([]);
  const [pickerAdded, setPickerAdded] = useState<string[]>([]);
  const openPicker = () => {
    setPickerExclude(draft.exercises.map(e => e.exerciseId).filter((id): id is string => id !== null));
    setPickerAdded([]);
    setPickerOpen(true);
  };
  const [swapIndex, setSwapIndex] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [nameError, setNameError] = useState('');
  const nameInput = useRef<HTMLInputElement>(null);

  const muscleSummary = useMemo(
    () => getPlannedMuscleCredits(draft.exercises, exercises),
    [draft.exercises, exercises]
  );

  function updateSet(exerciseIndex: number, setIndex: number, patch: Partial<SetPrescription>) {
    setDraft(current => ({
      ...current,
      exercises: current.exercises.map((exercise, i) =>
        i === exerciseIndex
          ? {
              ...exercise,
              sets: exercise.sets.map((set, j) => (j === setIndex ? { ...set, ...patch } : set))
            }
          : exercise
      )
    }));
  }

  function addExercise(chosen: Exercise) {
    const id = crypto.randomUUID();
    setDraft(current => ({
      ...current,
      exercises: [
        ...current.exercises,
        {
          id,
          exerciseId: chosen.id,
          sourceName: chosen.name,
          name: chosen.name,
          note: '',
          position: current.exercises.length,
          sets: [
            blankSetPrescription(chosen.loadModel),
            blankSetPrescription(chosen.loadModel),
            blankSetPrescription(chosen.loadModel)
          ],
          sequenceGroup: '',
          substitutions: [],
          loadModel: chosen.loadModel
        }
      ]
    }));
    // One movement added opens to be set up; several stay a list to go through.
    openExercise(pickerAdded.length === 0 ? id : null);
    setPickerAdded(current => [...current, chosen.id]);
  }

  async function handleRestoreWorkout() {
    if (!draft.id) return;
    try {
      const restored = await api.restoreTemplate(draft.id, draft.revision ?? undefined);
      setDraft({
        id: restored.id,
        name: restored.name,
        focus: restored.focus,
        revision: restored.revision,
        exercises: structuredClone(restored.exercises),
        canRestore: restored.canRestore,
        isLegacyBaseline: restored.isLegacyBaseline
      });
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Could not restore default workout.');
    }
  }

  async function handleRestoreExercise(exerciseId: string) {
    if (!draft.id) return;
    try {
      await api.restoreTemplateSubstitution(draft.id, {
        templateExerciseId: exerciseId,
        scope: 'slot',
        revision: draft.revision ?? undefined,
        idempotencyId: crypto.randomUUID()
      });
      const updated = await api.getTemplate(draft.id);
      setDraft(curr => ({
        ...curr,
        revision: updated.revision,
        exercises: structuredClone(updated.exercises),
        canRestore: updated.canRestore,
        isLegacyBaseline: updated.isLegacyBaseline
      }));
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Could not restore exercise default.');
    }
  }

  function handlePairExercises(idA: string, idB: string) {
    setDraft(curr => ({
      ...curr,
      exercises: pairExercises(curr.exercises, idA, idB)
    }));
  }

  function handleUnlinkExercise(id: string) {
    setDraft(curr => ({
      ...curr,
      exercises: unlinkExercise(curr.exercises, id)
    }));
  }

  async function handleSave() {
    const nameProblem = validateName(draft.name, 'Workout name');
    if (nameProblem) {
      setNameError(nameProblem);
      setError('');
      nameInput.current?.focus();
      return;
    }
    const validationError = validateTemplateDraft(draft.name, draft.focus, draft.exercises, exercises);
    if (validationError) {
      setError(validationError);
      return;
    }
    setError('');
    try {
      await onSave(draft);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Could not save the workout. Try again.');
    }
  }

  return (
    <>
      <Modal
        title={draft.id ? `Edit ${draft.name || 'workout'}` : 'Build a workout'}
        onClose={onClose}
        wide
      >
        <div className="modal-body workout-builder-body">
          <div className="workout-builder-meta">
            <Field
              ref={nameInput}
              label="Workout name"
              value={draft.name}
              placeholder="e.g. Full Body Power or Push A"
              error={nameError || undefined}
              onChange={e => {
                setDraft({ ...draft, name: e.target.value });
                if (nameError) setNameError('');
              }}
            />
            <label className="field">
              <span>Focus</span>
              <Select
                name="workout-focus"
                label="Focus"
                value={draft.focus}
                onChange={value => setDraft({ ...draft, focus: value })}
                options={[
                  { value: '', label: 'None' },
                  ...(draft.focus && !FOCUS_OPTIONS.includes(draft.focus as typeof FOCUS_OPTIONS[number])
                    ? [{ value: draft.focus, label: draft.focus }]
                    : []),
                  ...FOCUS_OPTIONS.map(item => ({ value: item, label: item }))
                ]}
              />
            </label>
            {draft.isLegacyBaseline && (
              <p className="muted small-copy">
                Restores to current saved version (earlier history unavailable)
              </p>
            )}
          </div>

          {draft.exercises.length > 0 && <ProgramMusclePreview summary={muscleSummary} />}

          <div className="workout-builder-exercises">
            <div className="section-heading">
              <h3>Exercises ({draft.exercises.length})</h3>
              <Button
                variant="secondary"
                onClick={openPicker}
              >
                <Plus size={16} />
                Add exercise
              </Button>
            </div>

            {draft.exercises.length === 0 ? (
              <div className="empty-message">
                <Dumbbell size={28} />
                <h4>No exercises added yet</h4>
                <p>Add movements from the library to configure sets, reps, and RIR targets.</p>
                {/* Save stays the dialog's one primary action; this starts the list. */}
                <Button variant="secondary" onClick={openPicker}>
                  <Plus size={16} />
                  Choose from library
                </Button>
              </div>
            ) : (
              draft.exercises.map((exercise, ei) => (
                <WorkoutPrescriptionCard
                  key={exercise.id}
                  exercise={exercise}
                  open={openId === exercise.id}
                  onToggle={heading => toggleExercise(exercise.id, heading)}
                  index={ei}
                  exercises={exercises}
                  allExercises={draft.exercises}
                  onPairExercises={targetId => handlePairExercises(exercise.id, targetId)}
                  onUnlinkExercise={() => handleUnlinkExercise(exercise.id)}
                  onUpdateExercise={patch =>
                    setDraft(curr => ({
                      ...curr,
                      exercises: curr.exercises.map((item, idx) =>
                        idx === ei ? { ...item, ...patch } : item
                      )
                    }))
                  }
                  onRemoveExercise={() =>
                    setDraft(curr => ({
                      ...curr,
                      exercises: curr.exercises.filter((_, idx) => idx !== ei)
                    }))
                  }
                  onOpenSwap={() => setSwapIndex(ei)}
                  onAddSet={() =>
                    setDraft(curr => ({
                      ...curr,
                      exercises: curr.exercises.map((item, idx) =>
                        idx === ei
                          ? {
                              ...item,
                              sets: [...item.sets, blankSetPrescription(item.loadModel)]
                            }
                          : item
                      )
                    }))
                  }
                  onUpdateSet={(si, patch) => updateSet(ei, si, patch)}
                  onRemoveSet={si =>
                    setDraft(curr => ({
                      ...curr,
                      exercises: curr.exercises.map((item, idx) =>
                        idx === ei
                          ? {
                              ...item,
                              sets: item.sets.filter((_, sidx) => sidx !== si)
                            }
                          : item
                      )
                    }))
                  }
                  onRestoreExercise={exercise.canRestore && draft.id ? () => void handleRestoreExercise(exercise.id) : undefined}
                />
              ))
            )}
          </div>
        </div>

        <div className="modal-actions">
          {error && (
            <InlineError className="modal-actions-error" live="off">
              {error}
            </InlineError>
          )}
          {draft.id && draft.canRestore && (
            <Button variant="tertiary" disabled={busy} onClick={() => void handleRestoreWorkout()}>
              <RotateCcw size={15} />
              Restore default
            </Button>
          )}
          {draft.id && (
            <Button variant="destructive" disabled={busy} onClick={() => setDeleting(true)}>
              Delete workout
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={handleSave}>
            {busy ? 'Saving…' : 'Save workout'}
          </Button>
        </div>
      </Modal>

      {pickerOpen && (
        <Modal title="Add exercise to workout" wide onClose={() => setPickerOpen(false)}>
          <div className="modal-body">
            <ExerciseLibrary
              exercises={exercises}
              exclude={pickerExclude}
              added={pickerAdded}
              onSelect={id => {
                const chosen = exercises.find(e => e.id === id);
                if (chosen && !pickerAdded.includes(id)) addExercise(chosen);
              }}
            />
          </div>
          <div className="modal-actions picker-done-actions">
            {pickerAdded.length > 0 && <span className="picker-added-count" role="status">
              {pickerAdded.length} {pickerAdded.length === 1 ? 'exercise' : 'exercises'} added
            </span>}
            <Button variant="primary" onClick={() => setPickerOpen(false)}>Done</Button>
          </div>
        </Modal>
      )}

      {swapIndex !== null && (
        <Modal
          wide
          title={`Swap ${draft.exercises[swapIndex]?.name ?? 'exercise'}`}
          onClose={() => setSwapIndex(null)}
        >
          <div className="modal-body">
            <p className="source">Sets, reps, notes, and targets stay with this slot.</p>
            <ExerciseLibrary
              action="swap"
              exercises={exercises}
              currentExerciseId={swapIndex === null ? null : draft.exercises[swapIndex]?.exerciseId}
              preferredNames={swapIndex === null ? [] : draft.exercises[swapIndex]?.substitutions ?? []}
              exclude={draft.exercises
                .map(e => e.exerciseId)
                .filter((id): id is string => id !== null)}
              onSelect={id => {
                const chosen = exercises.find(item => item.id === id);
                if (!chosen) return;
                setDraft(curr => ({
                  ...curr,
                  exercises: curr.exercises.map((item, idx) =>
                    idx === swapIndex
                      ? {
                          ...item,
                          exerciseId: chosen.id,
                          name: chosen.name,
                          sourceName: chosen.name,
                          loadModel: chosen.loadModel,
                          sets: withExerciseResistance(item.sets, chosen)
                        }
                      : item
                  )
                }));
                setSwapIndex(null);
              }}
            />
          </div>
        </Modal>
      )}

      {deleting && draft.id && (
        <Modal title="Delete this workout?" onClose={() => setDeleting(false)}>
          <div className="modal-body">
            <p>Your completed sessions stay in your history.</p>
          </div>
          <div className="modal-actions">
            <Button onClick={() => setDeleting(false)}>Keep workout</Button>
            <Button variant="destructive" disabled={busy} onClick={() => void onDelete(draft.id!)}>
              Delete workout
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
