import type { DraftExercise, Exercise } from '../types';
import type { ExerciseEditing } from '../lib/exerciseEditScope';
import { ExercisePrescriptionCard } from './ExercisePrescriptionCard';
import { useExerciseDraft } from './useExerciseDraft';

/// An exercise of a program day. Its edits are held here, marked Edited, until the day's one Save,
/// then committed with a scope.
export function ExerciseEditor({ exercise: saved, open, onToggle, exercises, allDayExercises, rememberedRepWidths, editing, onRemove, onMove, onPairExercises, onUnlinkExercise, onCustomExerciseCreated, canRestore, onRestore }: {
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
  canRestore?: boolean;
  onRestore?: () => Promise<void>;
}) {
  const { exercise, setExercise, dirty, discard } = useExerciseDraft(saved, editing.unsaved);
  // The default is reached by restoring the saved row (when it differs) and dropping the held edits;
  // otherwise they would keep masking the restore.
  const restoreSaved = canRestore ? onRestore : undefined;
  const restore = async () => {
    await restoreSaved?.();
    discard();
  };

  return <ExercisePrescriptionCard
    exercise={exercise}
    onChange={setExercise}
    edited={dirty}
    keepWrittenName={editing.keepWrittenName}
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
    onRestore={restoreSaved || dirty ? restore : undefined}
  />;
}
