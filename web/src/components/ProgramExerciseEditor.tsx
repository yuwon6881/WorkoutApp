import type { DraftExercise, Exercise } from '../types';
import type { ExerciseEditing } from '../lib/exerciseEditScope';
import { ExercisePrescriptionCard } from './ExercisePrescriptionCard';
import { useExerciseDraft } from './useExerciseDraft';

/// An exercise of a program day. Its edits are held here, marked Edited, until the day's one Save,
/// then committed with a scope.
export function ExerciseEditor({ exercise: saved, open, onToggle, exercises, allDayExercises, rememberedRepWidths, editing, onRemove, onMove, onPairExercises, onUnlinkExercise, onCustomExerciseCreated }: {
  /// The exercise as last saved.
  exercise: DraftExercise;
  open: boolean;
  onToggle: (heading: HTMLElement) => void;
  exercises: Exercise[];
  allDayExercises: DraftExercise[];
  rememberedRepWidths: Map<number, number>;
  editing: ExerciseEditing;
  onRemove?: () => void;
  onMove: (by: -1 | 1) => void;
  onPairExercises: (targetLineId: string) => void;
  onUnlinkExercise: () => void;
  onCustomExerciseCreated?: () => Promise<void>;
}) {
  const { exercise, setExercise, dirty, discard } = useExerciseDraft(saved, editing.unsaved);
  // The default is the exercise as last saved, reached by dropping the held edits.
  const restore = async () => discard();

  return <ExercisePrescriptionCard
    exercise={exercise}
    onChange={setExercise}
    edited={dirty}
    open={open}
    onToggle={onToggle}
    exercises={exercises}
    allExercises={allDayExercises}
    rememberedRepWidths={rememberedRepWidths}
    onRemove={onRemove}
    canRemove={allDayExercises.length > 1}
    onMove={onMove}
    onPairExercises={onPairExercises}
    onUnlinkExercise={onUnlinkExercise}
    onCustomExerciseCreated={onCustomExerciseCreated}
    onRestore={dirty ? restore : undefined}
  />;
}
