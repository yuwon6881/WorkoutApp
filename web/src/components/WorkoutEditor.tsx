import { useLayoutEffect, useState } from 'react';
import { Dumbbell, Plus } from 'lucide-react';
import type { Exercise, LoggedSet, Session, Unit } from '../types';
import type { FillProvenance } from '../lib/fillProvenance';
import type { RestMode } from '../lib/restRange';
import { publishTextScale } from '../lib/textScale';
import { addedSessionExercise } from '../lib/workoutDraft';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { ModalHostContext } from './ui/ModalHost';
import { ExerciseLibrary } from './Exercises';
import { WorkoutExerciseStrip } from './WorkoutExerciseStrip';
import { WorkoutActiveExercise } from './WorkoutActiveExercise';
import type { SwapExercise } from './WorkoutSwapDialog';
import type { SaveExerciseWeights } from './useWorkoutWeightSettings';
import { WorkoutListChange } from './WorkoutListChange';
import { useExercisePager } from './useExercisePager';

type SetChange = { setId: string; patch: Partial<LoggedSet> };

export function WorkoutEditor({
  draft, unit, exercises, activeIndex, finishIntentAt, recoveryConflict, online,
  picker, onPicker, onAddExercise, onChange, onSaveExerciseNote, onEditSet, onToggleSet, onSelectExercise, onMoveExercise,
  onSwap, onRestore, onRemoveExercise, onSaveWeights, listChange = '',
  onCatalogNeeded, onOpenExercise, restMode = 'balanced', defaultRestSeconds = 90, provenance
}: {
  draft: Session; unit: Unit; exercises: Exercise[]; activeIndex: number; online: boolean;
  finishIntentAt: string | null; recoveryConflict: boolean;
  picker: boolean; onPicker: (open: boolean) => void; onAddExercise: () => void; onChange: (next: Session, setChange?: SetChange) => void;
  onSaveExerciseNote: (sessionExerciseId: string, note: string) => Promise<boolean>;
  onEditSet: (exerciseIndex: number, setIndex: number, patch: Partial<LoggedSet>) => void;
  onToggleSet: (exerciseIndex: number, setIndex: number) => void | boolean | Promise<void | boolean>; onSelectExercise: (index: number) => void;
  onMoveExercise: (from: number, to: number) => void;
  onSwap: SwapExercise;
  onRestore: (sessionExerciseId: string) => Promise<void>; onRemoveExercise: (index: number) => void;
  onSaveWeights?: SaveExerciseWeights;
  /** A swap or restore is with the server, in words. Its answer replaces the workout, so nothing is edited meanwhile. */
  listChange?: string;
  onCatalogNeeded?: () => Promise<void>;
  onOpenExercise?: (exerciseId: string) => void;
  restMode?: RestMode;
  defaultRestSeconds?: number;
  provenance?: { current: FillProvenance };
}) {
  // The exercise page is animated, and dialogs opened from inside it must not live in it.
  const [modalHost, setModalHost] = useState<HTMLDivElement | null>(null);
  const currentExercise = draft.exercises[activeIndex] ?? draft.exercises[0];
  const currentIndex = currentExercise ? draft.exercises.indexOf(currentExercise) : -1;
  const showingExercise = !recoveryConflict && !finishIntentAt && Boolean(currentExercise);
  // One exercise is a page: a sideways swipe anywhere on the workout moves to the neighbouring one.
  useLayoutEffect(() => publishTextScale(), []);
  const { page, swipe } = useExercisePager({
    index: currentIndex,
    pageKey: currentExercise?.id,
    count: draft.exercises.length,
    enabled: showingExercise && !listChange,
    onSelect: onSelectExercise
  });
  return <ModalHostContext.Provider value={modalHost}><div className="workout-swipe-surface" {...swipe}>
    <WorkoutExerciseStrip inert={Boolean(listChange)} exercises={draft.exercises} catalog={exercises} activeIndex={activeIndex} onSelect={onSelectExercise} onAdd={onAddExercise}
      addDisabled={!online || Boolean(finishIntentAt) || recoveryConflict} onMove={onMoveExercise} />

    <WorkoutListChange message={listChange} />

    <div className="modal-body workout-body" inert={Boolean(listChange)}>
      {/* The review card above the page says what happened and what can be done. */}
      {recoveryConflict ? null : finishIntentAt ? <div className="empty-message"><h3>Workout finished</h3><p>It is saved on this device and will sync when the server is reachable.</p></div> : currentExercise ? (
        <div className="workout-page" ref={page}>
          <WorkoutActiveExercise key={currentExercise.id} exercise={currentExercise} index={currentIndex}
            unit={unit} draft={draft} exercises={exercises} change={onChange} onSaveExerciseNote={onSaveExerciseNote} editSet={onEditSet} toggle={onToggleSet}
            online={online} onSwap={onSwap} onRestore={onRestore} onRemoveExercise={onRemoveExercise} onSaveWeights={onSaveWeights} onCatalogNeeded={onCatalogNeeded}
            onOpenExercise={onOpenExercise} restMode={restMode} defaultRestSeconds={defaultRestSeconds} provenance={provenance} />
        </div>
      ) : (
        <div className="empty-message"><Dumbbell size={30} /><h3>No exercises in this workout</h3>
          <Button variant="primary" disabled={!online || Boolean(finishIntentAt)} onClick={() => onPicker(true)}><Plus size={16} />Add an exercise</Button>
        </div>
      )}
    </div>

    {picker && <Modal wide title="Add an exercise" onClose={() => onPicker(false)}>
      <div className="modal-body"><ExerciseLibrary exercises={exercises} exclude={draft.exercises.map(exercise => exercise.exerciseId).filter((id): id is string => id !== null)}
        onSelect={id => {
          const chosen = exercises.find(exercise => exercise.id === id)!;
          const newExercise = addedSessionExercise(chosen, draft.exercises.length);
          onChange({ ...draft, exercises: [...draft.exercises, newExercise] });
          onSelectExercise(draft.exercises.length);
          onPicker(false);
        }} />
      </div>
    </Modal>}
    <div className="workout-modal-host" ref={setModalHost} />
  </div></ModalHostContext.Provider>;
}
