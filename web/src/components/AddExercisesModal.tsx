import { useState } from 'react';
import { Dumbbell, Plus } from 'lucide-react';
import type { DraftExercise, Exercise } from '../types';
import { customAsExercise } from '../lib/draftExerciseSwap';
import { MAX_EXERCISES_PER_WORKOUT } from '../lib/programLimits';
import { libraryExercise } from '../lib/workoutEditorDraft';
import { CustomExerciseModal } from './CustomExerciseModal';
import { ExerciseLibrary } from './Exercises';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';

/// Adds movements from the library to a workout or to a program's day. It stays open so several can be
/// added in one visit: what the day held when it opened is left out, and each one added since stays in
/// place marked Added. A movement the library lacks can be made here too. Mount it to open it.
export function AddExercisesModal({ title, planned, exercises, onAdd, onClose, onCustomExerciseCreated }: {
  title: string;
  /** What the day holds now. */
  planned: readonly DraftExercise[];
  exercises: Exercise[];
  /** `alone` is true for the first of a visit, which opens to be set up; several stay a list to go through. */
  onAdd: (added: DraftExercise, alone: boolean) => void;
  onClose: () => void;
  /** Reads the library again, so the rest of the page knows the new movement. */
  onCustomExerciseCreated?: () => Promise<void>;
}) {
  const [present] = useState(() => planned.map(exercise => exercise.exerciseId).filter((id): id is string => id !== null));
  const [added, setAdded] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  function add(chosen: Exercise | undefined) {
    if (!chosen || added.includes(chosen.id)) return;
    onAdd(libraryExercise(chosen), added.length === 0);
    setAdded(current => [...current, chosen.id]);
    if (planned.length + 1 >= MAX_EXERCISES_PER_WORKOUT) onClose();
  }

  return <><Modal title={title} wide onClose={onClose}>
    <div className="modal-body">
      <ExerciseLibrary exercises={exercises} exclude={present} added={added} onSelect={id => add(exercises.find(exercise => exercise.id === id))} />
    </div>
    <div className="modal-actions picker-done-actions">
      {added.length > 0 && <span className="picker-added-count" role="status">
        {added.length} {added.length === 1 ? 'exercise' : 'exercises'} added
      </span>}
      <Button variant="secondary" onClick={() => setCreating(true)}><Plus size={15} />Create custom exercise</Button>
      <Button variant="primary" onClick={onClose}>Done</Button>
    </div>
  </Modal>
    {creating && <CustomExerciseModal onClose={() => setCreating(false)} onExerciseCreated={async created => {
      // The new movement is added from the answer itself, so nobody waits for the library to be read again.
      setCreating(false);
      add(customAsExercise(created));
      void onCustomExerciseCreated?.().catch(() => undefined);
    }} />}
  </>;
}

/// What a day or workout says until it holds an exercise.
export function NoExercisesYet() {
  return <div className="empty-message">
    <Dumbbell size={28} aria-hidden="true" />
    <h4>No exercises added yet</h4>
    <p>Add exercises from the library, then set their reps, effort and rest.</p>
  </div>;
}
