import type { DraftExercise, Exercise, Template } from '../types';
import { templateExerciseInput, templateToDraft } from './activeSlot';
import { selectDraftExercise } from './draftExerciseSwap';
import { blankExercise, blankSet } from './importDraftWeeks';

/// One saved workout while it is being edited. Its exercises have the same shape a program day's do,
/// so both editors use the same exercise card.
export type WorkoutDraft = {
  id: string | null;
  name: string;
  /** The label an older version of the app let a workout carry. It is no longer shown or edited, only kept. */
  focus: string;
  revision: number | null;
  exercises: DraftExercise[];
  /** The exercises whose own default can be brought back. */
  restorable: string[];
  canRestore?: boolean;
  isLegacyBaseline?: boolean;
};

/// A movement picked from the library, ready to train as it is: three sets of 8 to 12, or of 30 to
/// 60 seconds when it is held.
export function libraryExercise(chosen: Exercise): DraftExercise {
  return selectDraftExercise({ ...blankExercise(), sets: [blankSet(), blankSet(), blankSet()] }, chosen, [chosen], false);
}

export const newWorkoutDraft = (): WorkoutDraft =>
  ({ id: null, name: '', focus: '', revision: null, exercises: [], restorable: [] });

export function editWorkoutDraft(template: Template): WorkoutDraft {
  return {
    id: template.id,
    name: template.name,
    focus: template.focus,
    revision: template.revision,
    exercises: templateToDraft(template).exercises,
    restorable: template.exercises.filter(exercise => exercise.canRestore).map(exercise => exercise.id),
    canRestore: template.canRestore,
    isLegacyBaseline: template.isLegacyBaseline
  };
}

/// The one exercise the server just restored, and the revision that came with it. Edits to every
/// other exercise are still the lifter's own and stay.
export function withRestoredExercise(draft: WorkoutDraft, saved: Template, exerciseId: string): WorkoutDraft {
  const restored = editWorkoutDraft(saved);
  const exercise = restored.exercises.find(item => item.lineId === exerciseId);
  return {
    ...draft,
    revision: restored.revision,
    restorable: restored.restorable,
    canRestore: restored.canRestore,
    isLegacyBaseline: restored.isLegacyBaseline,
    // Its superset is not part of the default: pairs may have changed here since the last save.
    exercises: exercise
      ? draft.exercises.map(item => item.lineId === exerciseId ? { ...exercise, sequenceGroup: item.sequenceGroup } : item)
      : restored.exercises
  };
}

/// What Save sends. A retry of a create must send the same body, so nothing here is generated.
export function workoutDraftInput(draft: WorkoutDraft) {
  return {
    name: draft.name.trim(), focus: draft.focus.trim(), note: null, revision: draft.revision,
    exercises: draft.exercises.map(templateExerciseInput)
  };
}

/// What the lifter can change, as one comparable value.
export const workoutDraftSnapshot = (draft: WorkoutDraft): string => JSON.stringify([draft.name, draft.exercises]);
