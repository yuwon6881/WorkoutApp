import { useState } from 'react';
import type { Exercise, SessionExercise, Unit } from '../types';
import { countSets, tickedSets } from '../lib/training';
import { ExerciseLibrary } from './Exercises';
import { LoggedSetList } from './LoggedSetList';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { LiftLoader } from './ui/LiftLoader';
import { Modal } from './ui/Modal';
import { useSettled } from './useSettled';

/// Long enough that the second tap of a double tap on the library does not agree to losing sets.
const CONFIRM_MS = 600;

export type SwapExercise = (
  sessionExerciseId: string, replacementExerciseId: string | null, replacementName: string, removeLoggedSets?: string[]
) => Promise<void>;

/// Picks what takes an exercise's place. Logged sets belong to the movement actually lifted, so when there are any the
/// choice is followed by a second question that shows them, and only a yes to that swaps.
export function WorkoutSwapDialog({ exercise, exercises, unit, keepsOthers, online, catalogError, onRetryCatalog, onSwap, onClose }: {
  exercise: SessionExercise;
  exercises: Exercise[];
  unit: Unit;
  /** The workout holds more than this exercise. */
  keepsOthers: boolean;
  online: boolean;
  catalogError: string;
  onRetryCatalog: () => void;
  onSwap: SwapExercise;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<Exercise | null>(null);
  // What was agreed to stays on screen while the swap is on its way, though the workout behind it has already changed.
  const [swapping, setSwapping] = useState<SessionExercise | null>(null);
  const busy = swapping !== null;
  const losing = swapping ?? exercise;
  const logged = tickedSets([losing]).map(set => set.id);
  const settled = useSettled(`${chosen?.id ?? ''}:${logged.join()}`, CONFIRM_MS);

  async function swap(replacement: Exercise) {
    setSwapping(exercise);
    // The sets on screen, by name: one logged on the watch meanwhile is not among them, and stops the swap.
    await onSwap(exercise.id, replacement.id, replacement.name, logged);
    onClose();
  }

  if (chosen && logged.length) return <Modal title={`Lose ${countSets(logged.length)}?`} onClose={busy ? () => undefined : onClose}>
    <div className="modal-body">
      <p>{losing.name} becomes {chosen.name}, and what you logged for it in this workout is removed. This cannot be undone.</p>
      <LoggedSetList exercise={losing} unit={unit} />
      {keepsOthers && <p className="muted">Your other exercises keep their sets.</p>}
    </div>
    <div className="modal-actions">
      <Button disabled={busy} onClick={onClose}>Keep my sets</Button>
      <Button variant="destructive" disabled={busy || !settled} onClick={() => void swap(chosen)}>
        {busy && <LiftLoader size="sm" />}{busy ? 'Swapping…' : 'Swap and lose sets'}
      </Button>
    </div>
  </Modal>;

  return <Modal wide title={`Swap ${exercise.name}`} onClose={onClose}>
    <div className="modal-body">
      {catalogError && <CardFeedback message={catalogError} action={{ label: 'Retry exercises', onClick: onRetryCatalog }} />}
      <p className="source">
        {logged.length
          ? `The planned sets, reps and targets stay. The ${countSets(logged.length)} will be removed, and you are asked once more before that.`
          : 'The sets, reps and targets stay.'}
      </p>
      <ExerciseLibrary
        exercises={exercises}
        action="swap"
        currentExerciseId={exercise.exerciseId}
        preferredNames={exercise.substitutions}
        onSelect={id => {
          const replacement = exercises.find(item => item.id === id);
          if (!replacement) return;
          // Without a connection nothing can be swapped, so there is nothing to agree to; the workout says why.
          if (logged.length && online) setChosen(replacement);
          // With nothing to lose the choice is made: the workout says it is swapping until the server answers.
          else { onClose(); void onSwap(exercise.id, replacement.id, replacement.name); }
        }}
      />
    </div>
  </Modal>;
}
